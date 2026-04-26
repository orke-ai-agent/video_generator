# Project Map

## Active Product

- `video_maker/`
  Current app base. This is where ongoing product development lives right now.

## Active Runtime Zones

- `video_maker/server.js`
  Main HTTP entrypoint, route wiring, serialization, assembly endpoints, workflow/project APIs.
- `video_maker/server/database.js`
  Source of truth for workflows, projects, scenes, generations, and events.
- `video_maker/server/ai.js`
  Prompt-heavy worker implementations for planning, scene rewriting, preview generation, voice, sound, and video calls.
- `video_maker/server/media.js`
  ffmpeg/ffprobe layer, duration control, mux/mix/assembly rules.
- `video_maker/server/agent/`
  New orchestration zone. Keep the scenario director thin and move specialized work into isolated workers.
- `video_maker/lib/controllers/video_generator_controller.dart`
  App state and API coordination. Keep UI logic thin.
- `video_maker/lib/pages/video_generator_page.dart`
  Minimal operator UI. Do not spend time polishing unless it blocks workflow/project usability.
- `video_maker/lib/models/video_generator_models.dart`
  Client-side contract for workflows, projects, scenes, and assets.
- `video_maker/lib/services/video_generator_api.dart`
  Client-side API surface.

## Current Product Shape

- `workflow`
  Template object. Holds instructions, autonomy mode, selected assets, and reusable generation rules.
- `project`
  Concrete production run under one workflow. Owns the live scenario, chat/memory, scenes, assets, and final output.
- `scenario json`
  Main working object. A monolithic scenario state with block timings, prompts, references, and generation status.

## Source Donors

- `playwright_playground/`
  Source donor only. Reuse its ideas for agent loop design, memory, execution journal, block planning, and isolation boundaries.
- `video_maker/README.md`
  Legacy donor notes from the previous app shape. Reuse media pipeline knowledge, but continue reshaping architecture around workflow/project separation.

## Focus Rules

- Prefer prompt-driven logic over hardcoded parsing and one-off branches.
- Keep the scenario director orchestration-first. It should delegate to narrow workers instead of carrying execution detail in its own prompt.
- Avoid spending tokens on legacy UI structure unless it directly blocks workflow/project operation.
- Keep logging exhaustive: requests, responses, errors, decisions, and worker boundaries.
