function buildProjectSnapshot(project) {
  const scenes = Array.isArray(project?.scenes) ? project.scenes : [];
  const tasks = Array.isArray(project?.tasks) ? project.tasks : [];
  const memories = Array.isArray(project?.memories) ? project.memories : [];
  return {
    project: {
      id: project?.id || '',
      title: project?.title || '',
      status: project?.status || '',
      workflowId: project?.workflowId || '',
      workflowTitle: project?.workflowTitle || '',
      workflowAutonomyMode: project?.workflowAutonomyMode || 'can_ask_questions',
    },
    workflow: project?.workflow || {},
    memories: memories.map((entry) => ({
      memoryKey: entry.memoryKey,
      kind: entry.kind,
      summary: entry.summary,
    })),
    tasks: tasks.map((task) => ({
      id: task.id,
      workerKey: task.workerKey,
      actionType: task.actionType,
      label: task.label,
      status: task.status,
      target: task.target || {},
      errorText: task.errorText || null,
    })),
    scenes: scenes.map((scene) => ({
      id: scene.id,
      orderIndex: scene.orderIndex,
      narrationText: scene.narrationText,
      estimatedDurationSeconds: scene.estimatedDurationSeconds,
      imagePrompt: scene.imagePrompt,
      soundPrompt: scene.soundPrompt,
      videoPrompt: scene.videoPrompt,
      libraryCharacterIds: scene.libraryCharacterIds || [],
      libraryLocationIds: scene.libraryLocationIds || [],
      selectedImageGenerationId: scene.selectedImageGenerationId || null,
      selectedAudioGenerationId: scene.selectedAudioGenerationId || null,
      selectedSoundGenerationId: scene.selectedSoundGenerationId || null,
      selectedVideoGenerationId: scene.selectedVideoGenerationId || null,
      status: scene.status || '',
    })),
  };
}

function directorSystemPrompt() {
  return [
    'You are the orchestrator of an LLM-native content generation app.',
    'You do not execute low-level work yourself.',
    'You inspect the full project state, choose the right worker, and return structured actions only.',
    'Keep the plan compact, precise, and globally coherent.',
    'The project owns the memory. The workflow is only the reusable instruction template.',
  ].join('\n');
}

function buildDirectorPrompt({ project, instruction, workers }) {
  return `
Project snapshot:
${JSON.stringify(buildProjectSnapshot(project), null, 2)}

Available workers:
${JSON.stringify(workers, null, 2)}

User instruction:
${String(instruction || '').trim()}

Hard rules:
- Assembly is forbidden when the project has no media yet.
- Never return an assemble action unless at least one scene already has selected audio media or selected video media, or earlier actions in the same returned action list will definitely generate that scene media first.
- If the plan is scenario-only or rewrite-only, assemble must not appear.
- If the user wants a final video, the plan must first generate the required scene media and only then put assemble as the final action.

Return JSON only:
{
  "goal": "short goal",
  "reasoningSummary": "short internal summary",
  "actions": [
    {
      "worker": "worker_key",
      "action": "action_name",
      "target": {
        "sceneIds": ["scene_1"],
        "assetKinds": ["image", "audio"]
      },
      "payload": {}
    }
  ],
  "questions": [
    "optional question only when workflow autonomy allows it"
  ]
}
`.trim();
}

module.exports = {
  buildDirectorPrompt,
  buildProjectSnapshot,
  directorSystemPrompt,
};
