const { createWorkerCatalog } = require('./workers');
const {
  buildDirectorPrompt,
  buildProjectSnapshot,
  directorSystemPrompt,
} = require('./prompts');

function createScenarioDirector({ logger }) {
  const workers = createWorkerCatalog();

  function summarizeInstruction({ project, instruction }) {
    const autonomyMode =
      String(project?.workflowAutonomyMode || project?.workflow?.autonomyMode || '')
        .trim()
        .toLowerCase() || 'can_ask_questions';

    return {
      autonomyMode,
      systemPrompt: directorSystemPrompt(),
      prompt: buildDirectorPrompt({ project, instruction, workers }),
      snapshot: buildProjectSnapshot(project),
      workers,
    };
  }

  function logBoundary(event, payload) {
    logger?.info?.(`[scenario-director] ${event}`, payload);
  }

  return {
    summarizeInstruction,
    workers,
    logBoundary,
  };
}

module.exports = {
  createScenarioDirector,
};
