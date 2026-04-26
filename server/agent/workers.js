function createWorkerCatalog() {
  return [
    {
      key: 'research_worker',
      role: 'Collects outside information and returns a usable summary for project memory.',
      accepts: ['research'],
    },
    {
      key: 'scenario_worker',
      role: 'Owns full scenario generation and block-targeted scenario rewrites while preserving global context.',
      accepts: ['generate_scenario', 'rewrite_blocks'],
    },
    {
      key: 'preview_worker',
      role: 'Generates previews for selected blocks.',
      accepts: ['generate_previews'],
    },
    {
      key: 'voice_worker',
      role: 'Generates voice tracks and hides duration conform logic from the orchestrator.',
      accepts: ['generate_voice'],
    },
    {
      key: 'sound_worker',
      role: 'Generates background sound and hides timing mechanics from the orchestrator.',
      accepts: ['generate_sound'],
    },
    {
      key: 'video_worker',
      role: 'Generates low-cost videos from approved previews for selected blocks.',
      accepts: ['generate_video'],
    },
    {
      key: 'assemble_worker',
      role: 'Assembles the final output from completed blocks.',
      accepts: ['assemble'],
    },
  ];
}

module.exports = {
  createWorkerCatalog,
};
