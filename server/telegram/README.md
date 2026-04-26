# Telegram Bot

This is a minimal Telegram control surface for the web app.

It is meant for:
- choosing an existing workflow from chat
- choosing an existing project or creating a new one
- sending project instructions directly from Telegram chat
- reading the current script block by block

It is not meant for:
- editing workflow settings
- managing library assets
- replacing the web UI for detailed production work

## How It Works

The bot does not keep its own project database.

It uses the same backend and the same SQLite/storage data as the web app:
- workflows are loaded from the existing `/api/workflows`
- projects are loaded and created through the existing project APIs
- chat instructions are sent to the same orchestrator route used by the web app
- project selection state per Telegram chat is stored in SQLite in `telegram_chat_sessions`

That means Telegram and the web UI stay functionally in sync.

## User Flow

1. Open the bot and tap `Workflows`.
2. Choose a workflow from inline buttons.
3. Choose an existing project or tap `Create New Project`.
4. If creating a project:
   send the project name first, then send the idea/generation brief.
5. After a project is selected, any plain text message is forwarded into the project chat orchestrator.
6. Tap `Show Current Script` to receive the current blocks one by one.
7. When a task run finishes, the bot sends one compact completion message with check/error markers.

## Script Delivery

For each block, the bot sends:
- a text summary with narration text
- only the missing prompts for assets that do not exist yet
- media files separately when they already exist

Current Telegram limitations make a true "all assets in one single message" block view impractical when a block has image, video, and multiple audio files at once, so the bot sends one text summary per block plus the available media uploads.

## Configuration

The bot starts automatically when `TELEGRAM_BOT_TOKEN` is present in `.env`.

Optional environment variables:
- `TELEGRAM_LOCAL_API_BASE_URL`
  Override the local backend URL used by the bot. Defaults to `http://127.0.0.1:$PORT`.

## Files

- `server/telegram/bot.js`
  Telegram workflow/project orchestration logic.
- `server/telegram/local-api.js`
  Thin client for the local backend API.
- `server/telegram/telegram-api.js`
  Raw Telegram Bot API wrapper with request/response logging.

## Logging

The bot logs:
- Telegram API requests
- Telegram API responses
- local backend requests
- local backend responses
- incoming Telegram messages and callbacks
- processing errors

Sensitive token-like values are redacted by the shared logger sanitizer.
