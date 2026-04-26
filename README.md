# Video Generator API

This service is now optimized for one simple orchestration flow:

1. Send a topic or prompt.
2. Optionally pass generation config overrides.
3. The server creates an internal project and starts the full video generation run.
4. Poll project status until the final artifact is ready.

## Main Endpoints

### `POST /api/generate`

Create a project and immediately start generation.

Request body:

```json
{
  "topic": "a 30-second documentary-style short about the Iraq war",
  "config": {
    "language": "en",
    "aspectRatio": "9:16",
    "voice": "leo",
    "autonomyMode": "act_without_questions"
  },
  "targetDurationSeconds": 30
}
```

You can also send `prompt` or `instruction` instead of `topic`.

Response includes:

- `projectId`
- full `project`
- `statusUrl`
- `projectUrl`
- compact `summary`

### `GET /api/projects/:projectId/status`

Fetch compact execution status for polling.

### `GET /api/projects/:projectId`

Fetch full project state with:

- scenes
- tasks
- events
- selected assets
- final video/audio/subtitles URLs

### `POST /api/projects/:projectId/chat`

Continue an existing project with a new instruction.

### `GET /api/capabilities`

Returns the main entrypoints, supported config keys, and defaults.

### `GET /api/health`

Basic health check.

## Config Model

The main high-level config fields are:

- `language`
- `aspectRatio`
- `voice`
- `autonomyMode`
- `plannerModel`
- `previewImageModel`
- `audioModel`
- `soundModel`
- `videoModel`
- `sceneSecondsMin`
- `sceneSecondsMax`
- `projectNotes`
- `plannerPromptAddon`
- `previewStylePrompt`
- `animationDetailsPrompt`
- `videoPromptPrefix`
- `videoPromptSuffix`

Pass them inside `config`.

## Notes

- External workflow management is no longer required for the main API flow.
- The server automatically reuses or creates an internal `General` workflow.
- The old workflow and scene-level endpoints still exist for manual editing and UI usage, but they are no longer the primary orchestration interface.

## Minimal Example

```bash
curl -X POST http://127.0.0.1:3013/api/generate \
  -H 'Content-Type: application/json' \
  -d '{
    "topic": "a 15-second vertical documentary short about dogs",
    "config": {
      "language": "en",
      "aspectRatio": "9:16",
      "voice": "leo",
      "autonomyMode": "act_without_questions"
    },
    "targetDurationSeconds": 15
  }'
```

Then poll:

```bash
curl http://127.0.0.1:3013/api/projects/<projectId>/status
curl http://127.0.0.1:3013/api/projects/<projectId>
```
