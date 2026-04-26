const { createLogger } = require('../logger');

function createLocalApiClient({ baseUrl, logger = createLogger('telegram-local-api') }) {
  const normalizedBaseUrl = String(baseUrl || '').replace(/\/+$/, '');

  async function request(method, pathname, body) {
    const url = `${normalizedBaseUrl}${pathname}`;
    logger.info('Local API request', {
      method,
      pathname,
      body,
    });

    const response = await fetch(url, {
      method,
      headers: {
        'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    const payload = await response.json().catch(() => ({
      ok: false,
      error: `Non-JSON response from ${pathname}.`,
    }));

    logger.info('Local API response', {
      method,
      pathname,
      status: response.status,
      payload,
    });

    if (!response.ok || payload?.ok !== true) {
      throw new Error(String(payload?.error || `Request failed with ${response.status}.`));
    }

    return payload;
  }

  return {
    async listWorkflows() {
      const payload = await request('GET', '/api/workflows');
      return Array.isArray(payload.workflows) ? payload.workflows : [];
    },

    async listProjects(workflowId) {
      const suffix = workflowId ? `?workflowId=${encodeURIComponent(workflowId)}` : '';
      const payload = await request('GET', `/api/projects${suffix}`);
      return Array.isArray(payload.projects) ? payload.projects : [];
    },

    async loadProject(projectId) {
      const payload = await request('GET', `/api/projects/${encodeURIComponent(projectId)}`);
      return payload.project;
    },

    async createProject({ title, workflowId }) {
      const payload = await request('POST', '/api/projects', {
        title,
        scriptText: '',
        workflowId,
      });
      return payload.project;
    },

    async sendProjectInstruction(projectId, instruction) {
      const payload = await request(
        'POST',
        `/api/projects/${encodeURIComponent(projectId)}/chat`,
        { instruction },
      );
      return payload.project;
    },
  };
}

module.exports = {
  createLocalApiClient,
};
