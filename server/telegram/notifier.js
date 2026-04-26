const { createLogger } = require('../logger');
const { listTelegramChatSessions } = require('../database');
const { createTelegramApi } = require('./telegram-api');

const TELEGRAM_NOTIFICATION_LIMIT = 3500;

function truncateText(value, limit = TELEGRAM_NOTIFICATION_LIMIT) {
  const text = String(value || '').trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 3)).trimEnd()}...`;
}

function normalizeTaskLabel(task) {
  return String(task?.label || task?.actionType || 'Unnamed task').trim() || 'Unnamed task';
}

function taskStatusLine(task) {
  if (task?.status === 'done') {
    return `✅ ${normalizeTaskLabel(task)}\ndone · ${String(task?.workerKey || 'worker').trim() || 'worker'}`;
  }
  if (task?.status === 'failed') {
    return [
      `❌ ${normalizeTaskLabel(task)}`,
      `failed · ${String(task?.workerKey || 'worker').trim() || 'worker'}`,
      task?.errorText ? truncateText(task.errorText, 220) : '',
    ]
      .filter(Boolean)
      .join('\n');
  }
  return `⏳ ${normalizeTaskLabel(task)}\n${String(task?.status || 'pending').trim() || 'pending'} · ${String(task?.workerKey || 'worker').trim() || 'worker'}`;
}

function buildFinishedMessage(tasks) {
  const items = (Array.isArray(tasks) ? tasks : []).filter(
    (task) => task?.status === 'done' || task?.status === 'failed',
  );
  const failedCount = items.filter((task) => task.status === 'failed').length;
  const title = failedCount > 0 ? 'Task Finished With Errors' : 'Task Finished';
  const body = items.length
    ? items.map((task) => taskStatusLine(task)).join('\n\n')
    : '✅ Finished';
  return truncateText(`${title}\n\n${body}`);
}

function createTelegramNotifier({
  token = process.env.TELEGRAM_BOT_TOKEN || process.env.BOT_TOKEN,
  logger = createLogger('telegram-notifier'),
} = {}) {
  if (!String(token || '').trim()) {
    return null;
  }

  const telegram = createTelegramApi({
    token: String(token).trim(),
    logger: createLogger('telegram-api'),
  });

  async function notifyTaskRunFinished({ projectId, tasks }) {
    const sessions = listTelegramChatSessions().filter(
      (session) => String(session?.state?.selectedProjectId || '').trim() === String(projectId || '').trim(),
    );
    if (!sessions.length) {
      logger.info('No Telegram chats selected for finished project run.', { projectId });
      return;
    }

    const message = buildFinishedMessage(tasks);
    await Promise.all(
      sessions.map(async (session) => {
        try {
          await telegram.sendMessage(session.chatId, message);
        } catch (error) {
          logger.error('Telegram finished-run notification failed.', error, {
            projectId,
            chatId: session.chatId,
          });
        }
      }),
    );
  }

  return {
    notifyTaskRunFinished,
  };
}

module.exports = {
  createTelegramNotifier,
};
