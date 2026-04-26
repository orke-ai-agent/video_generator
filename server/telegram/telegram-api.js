const fs = require('fs');
const path = require('path');

const { createLogger } = require('../logger');

function guessMimeType(filePath) {
  const extension = path.extname(String(filePath || '')).toLowerCase();
  switch (extension) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.mp4':
      return 'video/mp4';
    case '.mp3':
      return 'audio/mpeg';
    case '.wav':
      return 'audio/wav';
    case '.ogg':
      return 'audio/ogg';
    default:
      return 'application/octet-stream';
  }
}

function serializeReplyMarkup(replyMarkup) {
  return replyMarkup ? JSON.stringify(replyMarkup) : undefined;
}

function isLongPoll(method, payload) {
  return method === 'getUpdates' && Number(payload?.timeout || 0) > 0;
}

function shouldLogTelegramRequest(method, payload) {
  return !isLongPoll(method, payload);
}

function shouldLogTelegramResponse(method, payload, response, result) {
  if (!isLongPoll(method, payload)) {
    return true;
  }

  if (!response?.ok || result?.ok !== true) {
    return true;
  }

  return Array.isArray(result?.result) && result.result.length > 0;
}

function createTelegramApi({ token, logger = createLogger('telegram-api') }) {
  const apiBaseUrl = `https://api.telegram.org/bot${token}`;

  async function call(method, payload = {}, files = []) {
    const url = `${apiBaseUrl}/${method}`;
    if (shouldLogTelegramRequest(method, payload)) {
      logger.info('Telegram API request', {
        method,
        payload,
        fileCount: Array.isArray(files) ? files.length : 0,
      });
    }

    let response;
    if (Array.isArray(files) && files.length) {
      const form = new FormData();
      for (const [key, value] of Object.entries(payload || {})) {
        if (value === undefined) continue;
        form.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
      }
      for (const file of files) {
        const buffer = await fs.promises.readFile(file.path);
        form.append(
          file.field,
          new Blob([buffer], { type: file.mimeType || guessMimeType(file.path) }),
          file.filename || path.basename(file.path),
        );
      }
      response = await fetch(url, {
        method: 'POST',
        body: form,
      });
    } else {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload || {}),
      });
    }

    const result = await response.json().catch(() => ({
      ok: false,
      description: `Non-JSON response from Telegram method ${method}.`,
    }));

    if (shouldLogTelegramResponse(method, payload, response, result)) {
      logger.info('Telegram API response', {
        method,
        status: response.status,
        ok: result?.ok === true,
        result,
      });
    }

    if (!response.ok || result?.ok !== true) {
      throw new Error(String(result?.description || `Telegram API ${method} failed.`));
    }
    return result.result;
  }

  return {
    call,
    getMe() {
      return call('getMe');
    },
    getUpdates({ offset, timeout = 20, limit = 100, allowedUpdates } = {}) {
      return call('getUpdates', {
        offset,
        timeout,
        limit,
        allowed_updates: allowedUpdates,
      });
    },
    answerCallbackQuery(callbackQueryId, text) {
      return call('answerCallbackQuery', {
        callback_query_id: callbackQueryId,
        text: text || undefined,
      });
    },
    setMyCommands(commands) {
      return call('setMyCommands', {
        commands,
      });
    },
    sendMessage(chatId, text, options = {}) {
      return call('sendMessage', {
        chat_id: chatId,
        text,
        reply_markup: options.replyMarkup,
      });
    },
    sendPhoto(chatId, filePath, options = {}) {
      return call(
        'sendPhoto',
        {
          chat_id: chatId,
          caption: options.caption || undefined,
          reply_markup: options.replyMarkup,
        },
        [
          {
            field: 'photo',
            path: filePath,
          },
        ],
      );
    },
    sendVideo(chatId, filePath, options = {}) {
      return call(
        'sendVideo',
        {
          chat_id: chatId,
          caption: options.caption || undefined,
          reply_markup: options.replyMarkup,
          supports_streaming: true,
        },
        [
          {
            field: 'video',
            path: filePath,
          },
        ],
      );
    },
    sendAudio(chatId, filePath, options = {}) {
      return call(
        'sendAudio',
        {
          chat_id: chatId,
          caption: options.caption || undefined,
          title: options.title || undefined,
          performer: options.performer || undefined,
          reply_markup: options.replyMarkup,
        },
        [
          {
            field: 'audio',
            path: filePath,
          },
        ],
      );
    },
    editMessageMedia(chatId, messageId, media, filePath, options = {}) {
      const payload = {
        chat_id: chatId,
        message_id: messageId,
        media: filePath
          ? {
              ...media,
              media: 'attach://media_file',
            }
          : media,
        reply_markup: options.replyMarkup,
      };

      const files = filePath
        ? [
            {
              field: 'media_file',
              path: filePath,
            },
          ]
        : [];

      return call('editMessageMedia', payload, files);
    },
    serializeReplyMarkup,
  };
}

module.exports = {
  createTelegramApi,
  guessMimeType,
  serializeReplyMarkup,
};
