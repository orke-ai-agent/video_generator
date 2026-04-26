import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:get/get.dart';
import 'package:video_player/video_player.dart';

import '../controllers/video_generator_controller.dart';
import '../models/video_generator_models.dart';
import '../services/save_shortcut_stub.dart'
    if (dart.library.html) '../services/save_shortcut_web.dart';

String _displayTitle(String value, String fallback) {
  return value.isEmpty ? fallback : value;
}

class VideoGeneratorPage extends StatefulWidget {
  const VideoGeneratorPage({super.key});

  static const _bg = Color(0xFFF3F3F3);
  static const _panel = Colors.white;
  static const _border = Color(0xFFD5D5D5);
  static const _text = Color(0xFF1F1F1F);
  static const _muted = Color(0xFF666666);
  static const _accent = Color(0xFF222222);

  @override
  State<VideoGeneratorPage> createState() => _VideoGeneratorPageState();
}

class _VideoGeneratorPageState extends State<VideoGeneratorPage> {
  SaveShortcutHandle? _saveShortcutHandle;

  @override
  void initState() {
    super.initState();
    _saveShortcutHandle = registerGlobalSaveShortcut(() {
      if (!Get.isRegistered<VideoGeneratorController>()) return;
      final controller = Get.find<VideoGeneratorController>();
      if (controller.selectedProject != null) {
        controller.saveProject();
      } else if (controller.selectedWorkflow != null) {
        controller.saveWorkflow();
      }
    });
  }

  @override
  void dispose() {
    disposeGlobalSaveShortcut(_saveShortcutHandle);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return GetBuilder<VideoGeneratorController>(
      builder: (controller) {
        if (controller.isBootstrapping) {
          return const Scaffold(
            body: Center(child: CircularProgressIndicator()),
          );
        }

        return CallbackShortcuts(
          bindings: {
            const SingleActivator(LogicalKeyboardKey.keyS, meta: true): () {
              if (controller.selectedProject != null) {
                controller.saveProject();
              } else if (controller.selectedWorkflow != null) {
                controller.saveWorkflow();
              }
            },
            const SingleActivator(LogicalKeyboardKey.keyS, control: true): () {
              if (controller.selectedProject != null) {
                controller.saveProject();
              } else if (controller.selectedWorkflow != null) {
                controller.saveWorkflow();
              }
            },
          },
          child: Focus(
            autofocus: true,
            child: Scaffold(
              backgroundColor: VideoGeneratorPage._bg,
              body: SafeArea(
                child: Row(
                  children: [
                    SizedBox(
                      width: 320,
                      child: _Sidebar(controller: controller),
                    ),
                    Container(width: 1, color: VideoGeneratorPage._border),
                    Expanded(
                      child: controller.selectedProject != null
                          ? _ProjectWorkspace(
                              controller: controller,
                              project: controller.selectedProject!,
                            )
                          : controller.selectedWorkflow != null
                          ? _WorkflowWorkspace(
                              controller: controller,
                              workflow: controller.selectedWorkflow!,
                            )
                          : _EmptyState(controller: controller),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

class _Sidebar extends StatelessWidget {
  const _Sidebar({required this.controller});

  final VideoGeneratorController controller;

  @override
  Widget build(BuildContext context) {
    final showingWorkflows =
        controller.showingWorkflowList || controller.selectedWorkflow == null;

    return Container(
      color: VideoGeneratorPage._panel,
      padding: const EdgeInsets.all(20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            'AI Content Farmer',
            style: TextStyle(
              fontSize: 28,
              fontWeight: FontWeight.w800,
              color: VideoGeneratorPage._text,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            showingWorkflows ? 'Workflows' : 'Projects',
            style: const TextStyle(color: VideoGeneratorPage._muted),
          ),
          const SizedBox(height: 16),
          if (showingWorkflows)
            FilledButton.icon(
              onPressed: controller.isBusy('create-workflow')
                  ? null
                  : controller.createWorkflow,
              icon: const Icon(Icons.add),
              label: const Text('New Workflow'),
              style: FilledButton.styleFrom(
                backgroundColor: VideoGeneratorPage._accent,
                foregroundColor: Colors.white,
              ),
            )
          else ...[
            OutlinedButton.icon(
              onPressed: controller.backToWorkflowList,
              icon: const Icon(Icons.arrow_back),
              label: const Text('Back'),
            ),
            const SizedBox(height: 10),
            FilledButton.icon(
              onPressed: controller.isBusy('create-project')
                  ? null
                  : controller.createProject,
              icon: const Icon(Icons.add),
              label: const Text('New Project'),
              style: FilledButton.styleFrom(
                backgroundColor: VideoGeneratorPage._accent,
                foregroundColor: Colors.white,
              ),
            ),
          ],
          const SizedBox(height: 18),
          Expanded(
            child: ListView.separated(
              itemCount: showingWorkflows
                  ? controller.workflows.length
                  : controller.projects.length,
              separatorBuilder: (_, _) => const SizedBox(height: 10),
              itemBuilder: (context, index) {
                if (showingWorkflows) {
                  final workflow = controller.workflows[index];
                  final selected =
                      workflow.id == controller.selectedWorkflow?.id &&
                      !controller.showingWorkflowList;
                  return _SidebarCard(
                    selected: selected,
                    title: _displayTitle(workflow.title, 'Untitled workflow'),
                    subtitle: workflow.description.isEmpty
                        ? 'No description yet'
                        : workflow.description,
                    meta:
                        '${workflow.projectCount} projects\n${workflow.autonomyMode.isEmpty ? 'No autonomy guidance' : workflow.autonomyMode}',
                    onTap: () => controller.selectWorkflow(workflow.id),
                  );
                }

                final project = controller.projects[index];
                final selected = project.id == controller.selectedProject?.id;
                return _SidebarCard(
                  selected: selected,
                  title: _displayTitle(project.title, 'Untitled project'),
                  subtitle: project.status,
                  meta: '${project.sceneCount} blocks',
                  onTap: () => controller.selectProject(project.id),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

class _SidebarCard extends StatelessWidget {
  const _SidebarCard({
    required this.selected,
    required this.title,
    required this.subtitle,
    required this.meta,
    required this.onTap,
  });

  final bool selected;
  final String title;
  final String subtitle;
  final String meta;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(18),
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: selected ? const Color(0xFFEAEAEA) : Colors.white,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: VideoGeneratorPage._border),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              title,
              style: const TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w700,
                color: VideoGeneratorPage._text,
              ),
            ),
            const SizedBox(height: 8),
            Text(
              subtitle,
              style: const TextStyle(color: VideoGeneratorPage._muted),
            ),
            const SizedBox(height: 8),
            Text(
              meta,
              style: const TextStyle(
                color: VideoGeneratorPage._text,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _EmptyState extends StatelessWidget {
  const _EmptyState({required this.controller});

  final VideoGeneratorController controller;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 520),
        child: _Panel(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'No workflow yet',
                style: TextStyle(
                  fontSize: 28,
                  fontWeight: FontWeight.w800,
                  color: VideoGeneratorPage._text,
                ),
              ),
              const SizedBox(height: 12),
              const Text(
                'Create a workflow first. Then you can attach assets, open its project list, and create a project from an idea.',
                style: TextStyle(color: VideoGeneratorPage._muted, height: 1.5),
              ),
              const SizedBox(height: 18),
              FilledButton.icon(
                onPressed: controller.isBusy('create-workflow')
                    ? null
                    : controller.createWorkflow,
                icon: const Icon(Icons.add),
                label: const Text('Create Workflow'),
                style: FilledButton.styleFrom(
                  backgroundColor: VideoGeneratorPage._accent,
                  foregroundColor: Colors.white,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _WorkflowWorkspace extends StatelessWidget {
  const _WorkflowWorkspace({required this.controller, required this.workflow});

  final VideoGeneratorController controller;
  final WorkflowRecord workflow;

  @override
  Widget build(BuildContext context) {
    final assets = controller.libraryItemsForKind('asset');
    final editingItem = controller.editingLibraryItem;
    final pickedAsset = controller.pickedLibraryAsset;

    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                controller.workflowTitleDraft.isEmpty
                    ? _displayTitle(workflow.title, 'Untitled workflow')
                    : controller.workflowTitleDraft,
                style: const TextStyle(
                  fontSize: 34,
                  fontWeight: FontWeight.w800,
                  color: VideoGeneratorPage._text,
                ),
              ),
            ),
            FilledButton(
              onPressed: controller.isBusy('save-workflow:${workflow.id}')
                  ? null
                  : controller.saveWorkflow,
              style: FilledButton.styleFrom(
                backgroundColor: VideoGeneratorPage._accent,
                foregroundColor: Colors.white,
              ),
              child: const Text('Save Workflow'),
            ),
          ],
        ),
        const SizedBox(height: 18),
        _Panel(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Workflow',
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                  color: VideoGeneratorPage._text,
                ),
              ),
              const SizedBox(height: 16),
              _InputField(
                label: 'Workflow name',
                initialValue: controller.workflowTitleDraft,
                onChanged: controller.setWorkflowTitle,
              ),
              const SizedBox(height: 12),
              _InputField(
                label: 'Workflow description',
                initialValue: controller.workflowDescriptionDraft,
                onChanged: controller.setWorkflowDescription,
                maxLines: 4,
              ),
              const SizedBox(height: 12),
              _InputField(
                label: 'Autonomy',
                hint:
                    'Example: Can ask clarifying questions before expensive generation.',
                initialValue:
                    controller.workflowDraft['autonomyMode']?.toString() ??
                    workflow.autonomyMode,
                onChanged: (value) =>
                    controller.setWorkflowField('autonomyMode', value),
                maxLines: 3,
              ),
              const SizedBox(height: 12),
              _SelectField(
                label: 'Scenario model',
                value:
                    controller.workflowDraft['plannerModel']?.toString() ??
                    workflow.settings['plannerModel']?.toString() ??
                    '',
                items: () {
                  final suggestions =
                      controller.config?.plannerModelSuggestions ??
                      const <String>[];
                  final currentValue =
                      controller.workflowDraft['plannerModel']?.toString() ??
                      workflow.settings['plannerModel']?.toString() ??
                      '';
                  final values = <String>[
                    ...suggestions,
                    if (currentValue.isNotEmpty &&
                        !suggestions.contains(currentValue))
                      currentValue,
                  ];
                  return values
                      .map(
                        (item) => DropdownMenuItem<String>(
                          value: item,
                          child: Text(item),
                        ),
                      )
                      .toList();
                }(),
                onChanged: (value) {
                  if (value == null || value.isEmpty) return;
                  controller.setWorkflowField('plannerModel', value);
                },
              ),
              const SizedBox(height: 12),
              _InputField(
                label: 'Workflow instructions',
                hint:
                    'Main persistent instructions for the writer/generator: style, language, timing, tone, references, restrictions, and process rules.',
                initialValue:
                    controller.workflowDraft['projectNotes']?.toString() ?? '',
                onChanged: (value) =>
                    controller.setWorkflowField('projectNotes', value),
                maxLines: 12,
              ),
              const SizedBox(height: 12),
              _InputField(
                label: 'Preview style instructions',
                hint:
                    'Explicit visual style for still previews. Leave empty if the main workflow instructions already define it.',
                initialValue:
                    controller.workflowDraft['previewStylePrompt']?.toString() ??
                    '',
                onChanged: (value) =>
                    controller.setWorkflowField('previewStylePrompt', value),
                maxLines: 6,
              ),
              const SizedBox(height: 12),
              _InputField(
                label: 'Preview negative instructions',
                hint:
                    'Optional hard exclusions for preview generation.',
                initialValue:
                    controller.workflowDraft['previewNegativePrompt']
                        ?.toString() ??
                    '',
                onChanged: (value) => controller.setWorkflowField(
                  'previewNegativePrompt',
                  value,
                ),
                maxLines: 4,
              ),
              const SizedBox(height: 12),
              _InputField(
                label: 'Animation instructions',
                hint:
                    'Optional motion rules for image-to-video animation.',
                initialValue:
                    controller.workflowDraft['animationDetailsPrompt']
                        ?.toString() ??
                    '',
                onChanged: (value) => controller.setWorkflowField(
                  'animationDetailsPrompt',
                  value,
                ),
                maxLines: 4,
              ),
            ],
          ),
        ),
        const SizedBox(height: 18),
        _Panel(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Assets',
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                  color: VideoGeneratorPage._text,
                ),
              ),
              const SizedBox(height: 8),
              const Text(
                'Add any reusable reference here: character, object, celebrity, prop, place, or anything else. One image plus description.',
                style: TextStyle(
                  color: VideoGeneratorPage._muted,
                  height: 1.45,
                ),
              ),
              const SizedBox(height: 16),
              _InputField(
                label: 'Asset name',
                initialValue: controller.libraryItemNameDraft,
                onChanged: controller.setLibraryItemName,
              ),
              const SizedBox(height: 12),
              _InputField(
                label: 'Asset description',
                initialValue: controller.libraryItemDescriptionDraft,
                onChanged: controller.setLibraryItemDescription,
                maxLines: 4,
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 10,
                runSpacing: 10,
                children: [
                  FilledButton.icon(
                    onPressed: controller.pickLibraryAsset,
                    icon: const Icon(Icons.upload),
                    label: Text(
                      pickedAsset == null ? 'Pick Image' : 'Replace Image',
                    ),
                    style: FilledButton.styleFrom(
                      backgroundColor: VideoGeneratorPage._accent,
                      foregroundColor: Colors.white,
                    ),
                  ),
                  if (pickedAsset != null)
                    OutlinedButton(
                      onPressed: controller.clearLibraryAsset,
                      child: const Text('Clear Image'),
                    ),
                  FilledButton.icon(
                    onPressed: controller.isBusy('save-library-item')
                        ? null
                        : controller.createLibraryItem,
                    icon: const Icon(Icons.save),
                    label: Text(
                      editingItem == null ? 'Save Asset' : 'Save Changes',
                    ),
                    style: FilledButton.styleFrom(
                      backgroundColor: const Color(0xFF3B3B3B),
                      foregroundColor: Colors.white,
                    ),
                  ),
                  if (editingItem != null)
                    OutlinedButton(
                      onPressed: controller.cancelLibraryItemEditing,
                      child: const Text('Cancel'),
                    ),
                ],
              ),
              if (pickedAsset != null) ...[
                const SizedBox(height: 12),
                ClipRRect(
                  borderRadius: BorderRadius.circular(14),
                  child: Image.memory(
                    pickedAsset.bytes,
                    height: 180,
                    fit: BoxFit.cover,
                  ),
                ),
              ],
              const SizedBox(height: 18),
              if (assets.isEmpty)
                const Text(
                  'No assets yet.',
                  style: TextStyle(color: VideoGeneratorPage._muted),
                )
              else
                Column(
                  children: assets
                      .map(
                        (item) => Padding(
                          padding: const EdgeInsets.only(bottom: 10),
                          child: _AssetCard(
                            item: item,
                            selected: controller.isLibraryItemSelected(item),
                            busy: controller.isBusy(
                              'library-select:${item.id}',
                            ),
                            onSelect: (value) => controller
                                .toggleLibraryItemSelection(item, value),
                            onEdit: () =>
                                controller.startLibraryItemEditing(item),
                          ),
                        ),
                      )
                      .toList(),
                ),
            ],
          ),
        ),
      ],
    );
  }
}

class _ProjectWorkspace extends StatelessWidget {
  const _ProjectWorkspace({required this.controller, required this.project});

  final VideoGeneratorController controller;
  final ProjectRecord project;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  _displayTitle(project.title, 'Untitled project'),
                  style: const TextStyle(
                    fontSize: 34,
                    fontWeight: FontWeight.w800,
                    color: VideoGeneratorPage._text,
                  ),
                ),
              ),
              Wrap(
                spacing: 10,
                runSpacing: 10,
                children: [
                  FilledButton(
                    onPressed: controller.isBusy('save-project')
                        ? null
                        : controller.saveProject,
                    style: FilledButton.styleFrom(
                      backgroundColor: VideoGeneratorPage._accent,
                      foregroundColor: Colors.white,
                    ),
                    child: const Text('Save Project'),
                  ),
                  OutlinedButton(
                    onPressed: controller.isBusy('delete-project:${project.id}')
                        ? null
                        : controller.deleteSelectedProject,
                    child: const Text('Delete Project'),
                  ),
                ],
              ),
            ],
          ),
          if (controller.errorMessage != null) ...[
            const SizedBox(height: 16),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: const Color(0xFFFFE5E5),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0xFFE0A5A5)),
              ),
              child: Text(
                controller.errorMessage!,
                style: const TextStyle(color: Color(0xFF7A1F1F)),
              ),
            ),
          ],
          const SizedBox(height: 18),
          _Panel(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Project',
                  style: TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w800,
                    color: VideoGeneratorPage._text,
                  ),
                ),
                const SizedBox(height: 16),
                _InputField(
                  label: 'Project name',
                  initialValue: controller.projectTitleDraft,
                  onChanged: controller.setProjectTitle,
                ),
                if (project.scriptText.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  Text(
                    'Current brief: ${project.scriptText}',
                    style: const TextStyle(
                      color: VideoGeneratorPage._muted,
                      height: 1.45,
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 18),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: _ProjectChatPanel(
                  controller: controller,
                  project: project,
                ),
              ),
              const SizedBox(width: 18),
              SizedBox(
                width: 560,
                child: _ScenarioColumn(project: project),
              ),
            ],
          ),
          if ((project.finalVideoUrl ?? '').isNotEmpty) ...[
            const SizedBox(height: 18),
            _Panel(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Final Video',
                    style: TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w800,
                      color: VideoGeneratorPage._text,
                    ),
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 10,
                    runSpacing: 10,
                    children: [
                      FilledButton.icon(
                        onPressed: () =>
                            controller.downloadNativeDubVideo(project),
                        icon: const Icon(Icons.download_rounded),
                        label: const Text('Download video'),
                        style: FilledButton.styleFrom(
                          backgroundColor: VideoGeneratorPage._accent,
                          foregroundColor: Colors.white,
                        ),
                      ),
                      if ((project.finalAudioUrl ?? '').isNotEmpty)
                        OutlinedButton.icon(
                          onPressed: () =>
                              controller.downloadNativeDubAudio(project),
                          icon: const Icon(Icons.download_rounded),
                          label: const Text('Download audio'),
                        ),
                      if ((project.nativeSubtitlesUrl ?? '').isNotEmpty)
                        OutlinedButton.icon(
                          onPressed: () =>
                              controller.downloadNativeDubSubtitle(project),
                          icon: const Icon(Icons.download_rounded),
                          label: const Text('Download subtitles'),
                        ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  _FinalVideoCard(
                    videoUrl: project.finalVideoUrl!,
                    audioUrl: project.finalAudioUrl,
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _SceneCard extends StatelessWidget {
  const _SceneCard({required this.scene});

  final SceneStep scene;

  @override
  Widget build(BuildContext context) {
    final imageGeneration = _selectedGeneration('image');
    final voiceGeneration = _selectedGeneration('audio');
    final soundGeneration = _selectedGeneration('sound');
    final videoGeneration = _selectedGeneration('video');
    final sceneAssets = <LibraryItem>[
      ...scene.libraryCharacters,
      ...scene.libraryLocations,
    ];

    return _Panel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  'Block ${scene.orderIndex + 1}',
                  style: const TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w800,
                    color: VideoGeneratorPage._text,
                  ),
                ),
              ),
              Text(
                '${scene.estimatedDurationSeconds.toStringAsFixed(2)}s',
                style: const TextStyle(color: VideoGeneratorPage._muted),
              ),
            ],
          ),
          if (sceneAssets.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(
              'Assets in block: ${sceneAssets.map((item) => item.name).join(', ')}',
              style: const TextStyle(color: VideoGeneratorPage._muted),
            ),
          ],
          const SizedBox(height: 12),
          SelectableText(
            scene.narrationText,
            style: const TextStyle(
              color: VideoGeneratorPage._text,
              height: 1.45,
            ),
          ),
          const SizedBox(height: 12),
          _SceneField(label: 'Voice text', value: scene.narrationText),
          const SizedBox(height: 10),
          _SceneMediaCard(
            label: 'Voice',
            generation: voiceGeneration,
            kind: _SceneMediaKind.audio,
          ),
          const SizedBox(height: 10),
          _SceneField(label: 'Image prompt', value: scene.imagePrompt),
          const SizedBox(height: 10),
          _SceneMediaCard(
            label: 'Image',
            generation: imageGeneration,
            kind: _SceneMediaKind.image,
          ),
          const SizedBox(height: 10),
          _SceneField(label: 'Sound prompt', value: scene.soundPrompt),
          const SizedBox(height: 10),
          _SceneMediaCard(
            label: 'Sound',
            generation: soundGeneration,
            kind: _SceneMediaKind.audio,
          ),
          const SizedBox(height: 10),
          _SceneField(label: 'Animation prompt', value: scene.videoPrompt),
          const SizedBox(height: 10),
          _SceneMediaCard(
            label: 'Video',
            generation: videoGeneration,
            kind: _SceneMediaKind.video,
            companionAudioUrl:
                voiceGeneration?.assetUrl ?? soundGeneration?.assetUrl,
          ),
        ],
      ),
    );
  }

  GenerationAsset? _selectedGeneration(String kind) {
    final selectedId = switch (kind) {
      'image' => scene.selectedImageGenerationId,
      'audio' => scene.selectedAudioGenerationId,
      'sound' => scene.selectedSoundGenerationId,
      'video' => scene.selectedVideoGenerationId,
      _ => null,
    };
    if (selectedId == null || selectedId.isEmpty) {
      return null;
    }
    for (final item in scene.generations) {
      if (item.id == selectedId) return item;
    }
    return null;
  }
}

class _ProjectChatPanel extends StatelessWidget {
  const _ProjectChatPanel({required this.controller, required this.project});

  final VideoGeneratorController controller;
  final ProjectRecord project;

  List<ProjectEventRecord> _visibleChatEvents(List<ProjectEventRecord> input) {
    final latestTaskBatchIndexByRunId = <String, int>{};
    for (var index = 0; index < input.length; index += 1) {
      final event = input[index];
      final payload = event.payload;
      if ((payload?['kind']?.toString() ?? '') != 'task_batch') {
        continue;
      }
      final runId = payload?['runId']?.toString() ?? '';
      if (runId.isEmpty) {
        continue;
      }
      latestTaskBatchIndexByRunId[runId] = index;
    }

    final visible = <ProjectEventRecord>[];
    for (var index = 0; index < input.length; index += 1) {
      final event = input[index];
      final payload = event.payload;
      if ((payload?['kind']?.toString() ?? '') != 'task_batch') {
        visible.add(event);
        continue;
      }
      final runId = payload?['runId']?.toString() ?? '';
      if (runId.isEmpty || latestTaskBatchIndexByRunId[runId] == index) {
        visible.add(event);
      }
    }
    return visible;
  }

  @override
  Widget build(BuildContext context) {
    final chatEvents =
        project.events
            .where(
              (event) =>
                  event.scope == 'chat-user' ||
                  event.scope == 'chat-agent' ||
                  event.scope == 'chat-system',
            )
            .toList()
          ..sort((a, b) => a.createdAt.compareTo(b.createdAt));
    final visibleChatEvents = _visibleChatEvents(chatEvents);

    return _Panel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'Orchestrator chat',
            style: TextStyle(
              fontSize: 24,
              fontWeight: FontWeight.w800,
              color: VideoGeneratorPage._text,
            ),
          ),
          const SizedBox(height: 10),
          const Text(
            'Use chat for intent, corrections, feedback, and task history. The orchestrator updates the block scenario and reports execution progress here.',
            style: TextStyle(color: VideoGeneratorPage._muted, height: 1.45),
          ),
          const SizedBox(height: 16),
          if (chatEvents.isEmpty)
            const _ChatEmptyState()
          else
            Column(
              children: visibleChatEvents
                  .map(
                    (event) => Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: _ChatBubble(event: event),
                    ),
                  )
                  .toList(),
            ),
          const SizedBox(height: 16),
          _InputField(
            label: 'Message the orchestrator',
            hint:
                'Example: Generate previews for blocks 1 and 4. Regenerate voice for blocks 2 and 6. Saddam looks wrong around 15 to 19 seconds.',
            initialValue: controller.projectAgentDraft,
            onChanged: controller.setProjectAgentDraft,
            maxLines: 6,
          ),
          const SizedBox(height: 12),
          Align(
            alignment: Alignment.centerRight,
            child: FilledButton.icon(
              onPressed: controller.isBusy('project-agent-chat:${project.id}')
                  ? null
                  : controller.sendProjectAgentMessage,
              icon: const Icon(Icons.send),
              label: const Text('Send'),
              style: FilledButton.styleFrom(
                backgroundColor: VideoGeneratorPage._accent,
                foregroundColor: Colors.white,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ScenarioColumn extends StatelessWidget {
  const _ScenarioColumn({required this.project});

  final ProjectRecord project;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'Current scenario',
          style: TextStyle(
            fontSize: 24,
            fontWeight: FontWeight.w800,
            color: VideoGeneratorPage._text,
          ),
        ),
        const SizedBox(height: 12),
        if (project.scenes.isEmpty)
          const _Panel(
            child: Text(
              'No blocks yet. Ask the orchestrator to generate the first scenario.',
              style: TextStyle(color: VideoGeneratorPage._muted),
            ),
          )
        else
          Column(
            children: project.scenes
                .map(
                  (scene) => Padding(
                    padding: const EdgeInsets.only(bottom: 14),
                    child: _SceneCard(scene: scene),
                  ),
                )
                .toList(),
          ),
      ],
    );
  }
}

class _ChatEmptyState extends StatelessWidget {
  const _ChatEmptyState();

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: const Color(0xFFF7F7F7),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: VideoGeneratorPage._border),
      ),
      child: const Text(
        'No messages yet. Start with the project idea or ask for changes in specific blocks. The orchestrator will answer here and keep the execution history and scenario in sync.',
        style: TextStyle(color: VideoGeneratorPage._muted, height: 1.45),
      ),
    );
  }
}

class _ChatBubble extends StatelessWidget {
  const _ChatBubble({required this.event});

  final ProjectEventRecord event;

  @override
  Widget build(BuildContext context) {
    final isUser = event.scope == 'chat-user';
    final author = switch (event.scope) {
      'chat-user' => 'You',
      'chat-system' => 'System',
      _ => 'Orchestrator',
    };
    return Align(
      alignment: isUser ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: const BoxConstraints(maxWidth: 760),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: isUser ? const Color(0xFF222222) : const Color(0xFFF7F7F7),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(
            color: isUser
                ? const Color(0xFF222222)
                : VideoGeneratorPage._border,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              author,
              style: TextStyle(
                color: isUser ? Colors.white70 : VideoGeneratorPage._muted,
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 6),
            if ((event.payload?['kind']?.toString() ?? '') == 'task_batch')
              _TaskBatchMessageCard(
                payload: event.payload!,
                title: event.message,
                isUserBubble: isUser,
              )
            else
              SelectableText(
                event.message,
                style: TextStyle(
                  color: isUser ? Colors.white : VideoGeneratorPage._text,
                  height: 1.45,
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _SceneField extends StatelessWidget {
  const _SceneField({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFFF7F7F7),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: VideoGeneratorPage._border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: const TextStyle(
              fontWeight: FontWeight.w700,
              color: VideoGeneratorPage._text,
            ),
          ),
          const SizedBox(height: 8),
          SelectableText(
            value.isEmpty ? 'Empty' : value,
            style: const TextStyle(
              color: VideoGeneratorPage._muted,
              height: 1.45,
            ),
          ),
        ],
      ),
    );
  }
}

enum _SceneMediaKind { audio, image, video }

class _SceneMediaCard extends StatelessWidget {
  const _SceneMediaCard({
    required this.label,
    required this.generation,
    required this.kind,
    this.companionAudioUrl,
  });

  final String label;
  final GenerationAsset? generation;
  final _SceneMediaKind kind;
  final String? companionAudioUrl;

  @override
  Widget build(BuildContext context) {
    final assetUrl = generation?.assetUrl ?? '';
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFFF7F7F7),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: VideoGeneratorPage._border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: const TextStyle(
              fontWeight: FontWeight.w700,
              color: VideoGeneratorPage._text,
            ),
          ),
          const SizedBox(height: 8),
          if (generation == null)
            Text(
              '$label not generated',
              style: const TextStyle(color: VideoGeneratorPage._muted),
            )
          else ...[
            Text(
              generation!.model,
              style: const TextStyle(color: VideoGeneratorPage._muted),
            ),
            if ((generation!.durationSeconds ?? 0) > 0 ||
                ((generation!.width ?? 0) > 0 && (generation!.height ?? 0) > 0)) ...[
              const SizedBox(height: 6),
              Wrap(
                spacing: 12,
                runSpacing: 6,
                children: [
                  if ((generation!.durationSeconds ?? 0) > 0)
                    Text(
                      'Duration: ${generation!.durationSeconds!.toStringAsFixed(2)}s',
                      style: const TextStyle(color: VideoGeneratorPage._muted),
                    ),
                  if ((generation!.width ?? 0) > 0 && (generation!.height ?? 0) > 0)
                    Text(
                      'Size: ${generation!.width}x${generation!.height}',
                      style: const TextStyle(color: VideoGeneratorPage._muted),
                    ),
                ],
              ),
            ],
            if (assetUrl.isNotEmpty && kind == _SceneMediaKind.audio) ...[
              const SizedBox(height: 10),
              _AudioMediaControl(
                url: assetUrl,
                durationSeconds: generation!.durationSeconds,
              ),
            ] else if (assetUrl.isNotEmpty && kind == _SceneMediaKind.image) ...[
              const SizedBox(height: 10),
              _ImagePreviewCard(
                imageUrl: assetUrl,
                title: label,
              ),
            ] else if (assetUrl.isNotEmpty && kind == _SceneMediaKind.video) ...[
              const SizedBox(height: 10),
              _VideoPreviewCard(
                videoUrl: assetUrl,
                companionAudioUrl: companionAudioUrl,
                title: label,
              ),
            ] else if (assetUrl.isNotEmpty) ...[
              const SizedBox(height: 8),
              SelectableText(
                assetUrl,
                style: const TextStyle(
                  color: VideoGeneratorPage._muted,
                  height: 1.4,
                ),
              ),
            ],
          ],
        ],
      ),
    );
  }
}

class _AudioMediaControl extends StatelessWidget {
  const _AudioMediaControl({
    required this.url,
    this.durationSeconds,
  });

  final String url;
  final double? durationSeconds;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: VideoGeneratorPage._border),
      ),
      child: Row(
        children: [
          _PlayableMedia(url: url, isVideo: false),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              (durationSeconds ?? 0) > 0
                  ? 'Inline audio player · ${durationSeconds!.toStringAsFixed(2)}s'
                  : 'Inline audio player',
              style: const TextStyle(
                color: VideoGeneratorPage._muted,
                height: 1.35,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ImagePreviewCard extends StatelessWidget {
  const _ImagePreviewCard({
    required this.imageUrl,
    required this.title,
  });

  final String imageUrl;
  final String title;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(12),
      onTap: () {
        showDialog<void>(
          context: context,
          builder: (context) => _MediaDialog(
            title: title,
            child: InteractiveViewer(
              child: Image.network(
                imageUrl,
                fit: BoxFit.contain,
                errorBuilder: (context, error, stackTrace) => SelectableText(
                  imageUrl,
                  style: const TextStyle(color: VideoGeneratorPage._muted),
                ),
              ),
            ),
          ),
        );
      },
      child: Container(
        width: double.infinity,
        height: 220,
        padding: const EdgeInsets.all(8),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: VideoGeneratorPage._border),
        ),
        child: Image.network(
          imageUrl,
          fit: BoxFit.contain,
          errorBuilder: (context, error, stackTrace) => Center(
            child: SelectableText(
              imageUrl,
              style: const TextStyle(color: VideoGeneratorPage._muted),
            ),
          ),
        ),
      ),
    );
  }
}

class _VideoPreviewCard extends StatelessWidget {
  const _VideoPreviewCard({
    required this.videoUrl,
    required this.title,
    this.companionAudioUrl,
  });

  final String videoUrl;
  final String title;
  final String? companionAudioUrl;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(12),
      onTap: () {
        showDialog<void>(
          context: context,
          builder: (context) => _MediaDialog(
            title: title,
            child: _PlayableMedia(
              url: videoUrl,
              isVideo: true,
              companionAudioUrl: companionAudioUrl,
              expandToBounds: true,
            ),
          ),
        );
      },
      child: Container(
        width: double.infinity,
        height: 240,
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: VideoGeneratorPage._border),
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(12),
          child: _PlayableMedia(
            url: videoUrl,
            isVideo: true,
            companionAudioUrl: companionAudioUrl,
            expandToBounds: true,
          ),
        ),
      ),
    );
  }
}

class _FinalVideoCard extends StatelessWidget {
  const _FinalVideoCard({
    required this.videoUrl,
    this.audioUrl,
  });

  final String videoUrl;
  final String? audioUrl;

  @override
  Widget build(BuildContext context) {
    return _VideoPreviewCard(
      videoUrl: videoUrl,
      companionAudioUrl: audioUrl,
      title: 'Final Video',
    );
  }
}

class _MediaDialog extends StatelessWidget {
  const _MediaDialog({
    required this.title,
    required this.child,
  });

  final String title;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Dialog(
      insetPadding: const EdgeInsets.all(24),
      child: Container(
        width: double.infinity,
        constraints: const BoxConstraints(maxWidth: 1100, maxHeight: 760),
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              title,
              style: const TextStyle(
                fontSize: 20,
                fontWeight: FontWeight.w800,
                color: VideoGeneratorPage._text,
              ),
            ),
            const SizedBox(height: 14),
            Expanded(child: child),
          ],
        ),
      ),
    );
  }
}

class _PlayableMedia extends StatefulWidget {
  const _PlayableMedia({
    required this.url,
    required this.isVideo,
    this.companionAudioUrl,
    this.expandToBounds = false,
  });

  final String? url;
  final bool isVideo;
  final String? companionAudioUrl;
  final bool expandToBounds;

  @override
  State<_PlayableMedia> createState() => _PlayableMediaState();
}

class _PlayableMediaState extends State<_PlayableMedia> {
  VideoPlayerController? _controller;
  VideoPlayerController? _audioController;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant _PlayableMedia oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.url != widget.url ||
        oldWidget.isVideo != widget.isVideo ||
        oldWidget.companionAudioUrl != widget.companionAudioUrl) {
      _controller?.dispose();
      _audioController?.dispose();
      _controller = null;
      _audioController = null;
      _error = null;
      _load();
    }
  }

  Future<void> _load() async {
    final url = widget.url;
    if (url == null || url.isEmpty) return;
    try {
      final controller = VideoPlayerController.networkUrl(Uri.parse(url));
      await controller.initialize();
      controller.setLooping(widget.isVideo);
      VideoPlayerController? audioController;
      if (widget.isVideo &&
          widget.companionAudioUrl != null &&
          widget.companionAudioUrl!.isNotEmpty) {
        audioController = VideoPlayerController.networkUrl(
          Uri.parse(widget.companionAudioUrl!),
        );
        await audioController.initialize();
        audioController.setLooping(true);
      }
      if (!mounted) {
        await controller.dispose();
        await audioController?.dispose();
        return;
      }
      setState(() {
        _controller = controller;
        _audioController = audioController;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error.toString();
      });
    }
  }

  Future<void> _toggle() async {
    final controller = _controller;
    if (controller == null) return;
    if (controller.value.isPlaying) {
      await controller.pause();
      await _audioController?.pause();
    } else {
      final audioController = _audioController;
      if (audioController != null) {
        final target = controller.value.position;
        if ((audioController.value.position - target).inMilliseconds.abs() >
            180) {
          await audioController.seekTo(target);
        }
        await audioController.play();
      }
      await controller.play();
    }
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _controller?.dispose();
    _audioController?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null) {
      return Center(
        child: SelectableText(
          widget.url ?? _error!,
          style: const TextStyle(color: VideoGeneratorPage._muted),
        ),
      );
    }
    final controller = _controller;
    if (controller == null || !controller.value.isInitialized) {
      return widget.isVideo
          ? const Center(child: CircularProgressIndicator())
          : IconButton(onPressed: null, icon: const Icon(Icons.play_arrow));
    }
    if (widget.isVideo) {
      final content = Stack(
        alignment: Alignment.center,
        children: [
          SizedBox.expand(
            child: FittedBox(
              fit: BoxFit.contain,
              child: SizedBox(
                width: controller.value.size.width,
                height: controller.value.size.height,
                child: VideoPlayer(controller),
              ),
            ),
          ),
          IconButton.filled(
            onPressed: _toggle,
            style: IconButton.styleFrom(
              backgroundColor: Colors.white.withValues(alpha: 0.9),
              foregroundColor: VideoGeneratorPage._accent,
            ),
            icon: Icon(
              controller.value.isPlaying ? Icons.pause : Icons.play_arrow,
            ),
          ),
        ],
      );
      return widget.expandToBounds ? content : AspectRatio(
        aspectRatio: controller.value.aspectRatio,
        child: content,
      );
    }
    return IconButton.filledTonal(
      onPressed: _toggle,
      icon: Icon(controller.value.isPlaying ? Icons.pause : Icons.play_arrow),
    );
  }
}

class _TaskBatchMessageCard extends StatelessWidget {
  const _TaskBatchMessageCard({
    required this.payload,
    required this.title,
    required this.isUserBubble,
  });

  final Map<String, dynamic> payload;
  final String title;
  final bool isUserBubble;

  @override
  Widget build(BuildContext context) {
    final phase = payload['phase']?.toString() ?? 'progress';
    final tasks = (payload['tasks'] as List? ?? const [])
        .whereType<Map>()
        .map((item) => Map<String, dynamic>.from(item))
        .toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (title.isNotEmpty)
          Text(
            title,
            style: const TextStyle(
              color: VideoGeneratorPage._text,
              height: 1.45,
            ),
          ),
        if (title.isNotEmpty) const SizedBox(height: 10),
        Container(
          width: double.infinity,
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: VideoGeneratorPage._border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Task ${phase[0].toUpperCase()}${phase.substring(1)}',
                style: const TextStyle(
                  fontWeight: FontWeight.w800,
                  color: VideoGeneratorPage._text,
                ),
              ),
              const SizedBox(height: 10),
              if (tasks.isEmpty)
                const Text(
                  'No tasks in this update.',
                  style: TextStyle(color: VideoGeneratorPage._muted),
                )
              else
                Column(
                  children: tasks
                      .map(
                        (task) => Padding(
                          padding: const EdgeInsets.only(bottom: 10),
                          child: _TaskBatchRow(task: task),
                        ),
                      )
                      .toList(),
                ),
            ],
          ),
        ),
      ],
    );
  }
}

class _TaskBatchRow extends StatelessWidget {
  const _TaskBatchRow({required this.task});

  final Map<String, dynamic> task;

  @override
  Widget build(BuildContext context) {
    final status = task['status']?.toString() ?? 'todo';
    final blockNumbers = (task['blockNumbers'] as List? ?? const [])
        .map((item) => item.toString())
        .toList();
    final statusColor = switch (status) {
      'running' => const Color(0xFF9A6B00),
      'done' => const Color(0xFF1E7A31),
      'failed' => const Color(0xFF9B1C1C),
      _ => VideoGeneratorPage._muted,
    };

    Widget leading = Checkbox(
      value: status == 'done',
      onChanged: null,
      materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
    );
    if (status == 'running') {
      leading = const SizedBox(
        width: 24,
        height: 24,
        child: CircularProgressIndicator(strokeWidth: 2.4),
      );
    } else if (status == 'failed') {
      leading = const Icon(Icons.close_rounded, color: Color(0xFF9B1C1C));
    }

    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 2),
          child: leading,
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                task['label']?.toString() ?? 'Task',
                style: const TextStyle(
                  fontWeight: FontWeight.w700,
                  color: VideoGeneratorPage._text,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                [
                  status,
                  if (blockNumbers.isNotEmpty) 'Blocks ${blockNumbers.join(', ')}',
                  if ((task['workerKey']?.toString() ?? '').isNotEmpty)
                    task['workerKey'].toString(),
                ].join(' · '),
                style: TextStyle(color: statusColor),
              ),
              if ((task['errorText']?.toString() ?? '').isNotEmpty) ...[
                const SizedBox(height: 4),
                Text(
                  task['errorText'].toString(),
                  style: const TextStyle(
                    color: Color(0xFF9B1C1C),
                    height: 1.35,
                  ),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}

class _AssetCard extends StatelessWidget {
  const _AssetCard({
    required this.item,
    required this.selected,
    required this.busy,
    required this.onSelect,
    required this.onEdit,
  });

  final LibraryItem item;
  final bool selected;
  final bool busy;
  final ValueChanged<bool> onSelect;
  final VoidCallback onEdit;

  @override
  Widget build(BuildContext context) {
    final assetUrl = item.assetUrl ?? '';
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: VideoGeneratorPage._border),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (assetUrl.isNotEmpty)
            ClipRRect(
              borderRadius: BorderRadius.circular(10),
              child: Image.network(
                assetUrl,
                width: 84,
                height: 84,
                fit: BoxFit.cover,
                errorBuilder: (context, error, stackTrace) =>
                    _AssetFallback(name: item.name),
              ),
            )
          else
            _AssetFallback(name: item.name),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  item.name,
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                    color: VideoGeneratorPage._text,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  item.description.isEmpty
                      ? 'No description yet.'
                      : item.description,
                  style: const TextStyle(
                    color: VideoGeneratorPage._muted,
                    height: 1.4,
                  ),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Checkbox(
                      value: selected,
                      onChanged: busy
                          ? null
                          : (value) => onSelect(value == true),
                    ),
                    const Text('Use in workflow'),
                    const Spacer(),
                    TextButton(onPressed: onEdit, child: const Text('Edit')),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _AssetFallback extends StatelessWidget {
  const _AssetFallback({required this.name});

  final String name;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 84,
      height: 84,
      decoration: BoxDecoration(
        color: const Color(0xFFE8E8E8),
        borderRadius: BorderRadius.circular(10),
      ),
      alignment: Alignment.center,
      child: Text(
        name.isEmpty ? 'A' : name.characters.first.toUpperCase(),
        style: const TextStyle(
          fontSize: 28,
          fontWeight: FontWeight.w800,
          color: VideoGeneratorPage._text,
        ),
      ),
    );
  }
}

class _Panel extends StatelessWidget {
  const _Panel({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: VideoGeneratorPage._panel,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: VideoGeneratorPage._border),
      ),
      child: child,
    );
  }
}

class _InputField extends StatefulWidget {
  const _InputField({
    required this.label,
    required this.initialValue,
    required this.onChanged,
    this.hint,
    this.maxLines = 1,
  });

  final String label;
  final String initialValue;
  final ValueChanged<String> onChanged;
  final String? hint;
  final int maxLines;

  @override
  State<_InputField> createState() => _InputFieldState();
}

class _InputFieldState extends State<_InputField> {
  late final TextEditingController _controller;

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: widget.initialValue);
  }

  @override
  void didUpdateWidget(covariant _InputField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialValue != widget.initialValue &&
        _controller.text != widget.initialValue) {
      _controller.value = TextEditingValue(
        text: widget.initialValue,
        selection: TextSelection.collapsed(offset: widget.initialValue.length),
      );
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return TextFormField(
      controller: _controller,
      onChanged: widget.onChanged,
      minLines: widget.maxLines,
      maxLines: widget.maxLines,
      decoration: InputDecoration(
        labelText: widget.label,
        hintText: widget.hint,
        border: const OutlineInputBorder(),
      ),
    );
  }
}

class _SelectField extends StatelessWidget {
  const _SelectField({
    required this.label,
    required this.value,
    required this.items,
    required this.onChanged,
  });

  final String label;
  final String value;
  final List<DropdownMenuItem<String>> items;
  final ValueChanged<String?> onChanged;

  @override
  Widget build(BuildContext context) {
    final availableValues = items
        .map((item) => item.value)
        .whereType<String>()
        .toSet();
    final normalizedValue = availableValues.contains(value) ? value : null;

    return DropdownButtonFormField<String>(
      initialValue: normalizedValue,
      items: items,
      onChanged: onChanged,
      decoration: InputDecoration(
        labelText: label,
        border: const OutlineInputBorder(),
      ),
    );
  }
}
