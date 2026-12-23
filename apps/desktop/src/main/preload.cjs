const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('xcodeApi', {
  // Window controls
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowMaximize: () => ipcRenderer.invoke('window:maximize'),
  windowClose: () => ipcRenderer.invoke('window:close'),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  getSystemInfo: () => ipcRenderer.invoke('app:systemInfo'),

  // Agents
  listAgents: () => ipcRenderer.invoke('agents:list'),
  refreshAgents: () => ipcRenderer.invoke('agents:refresh'),
  toggleAgent: (agentId, enabled) => ipcRenderer.invoke('agents:toggle', agentId, enabled),
  updateAgentConfig: (agentId, patch) => ipcRenderer.invoke('agents:config', agentId, patch),
  installAgent: (agentId, target) => ipcRenderer.invoke('agents:install', agentId, target),
  updateAgent: (agentId) => ipcRenderer.invoke('agents:update', agentId),
  checkAgentUpdates: () => ipcRenderer.invoke('agents:checkUpdates'),

  // Projects & Conversations
  listProjects: () => ipcRenderer.invoke('projects:list'),
  pickAndAddProject: () => ipcRenderer.invoke('projects:pick'),
  addProject: (dirPath) => ipcRenderer.invoke('projects:add', dirPath),
  deleteProject: (id) => ipcRenderer.invoke('projects:delete', id),
  listProjectFiles: (projectId) => ipcRenderer.invoke('projects:listFiles', projectId),
  pickImages: () => ipcRenderer.invoke('projects:pickImages'),

  listConversations: (projectId) => ipcRenderer.invoke('conversations:list', projectId),
  createConversation: (opts) => ipcRenderer.invoke('conversations:create', opts),
  deleteConversation: (id) => ipcRenderer.invoke('conversations:delete', id),
  listMessages: (conversationId) => ipcRenderer.invoke('messages:list', conversationId),
  sendPrompt: (req) => ipcRenderer.invoke('prompt:send', req),

  // Permissions
  listPermissionRequests: () => ipcRenderer.invoke('permissions:list'),
  respondToPermission: (id, decision) => ipcRenderer.invoke('permissions:respond', id, decision),

  // Tasks
  listTasks: (filter) => ipcRenderer.invoke('tasks:list', filter),
  cancelTask: (taskId) => ipcRenderer.invoke('tasks:cancel', taskId),
  approveTask: (taskId) => ipcRenderer.invoke('tasks:approve', taskId),
  rejectTask: (taskId) => ipcRenderer.invoke('tasks:reject', taskId),
  reviewTask: (taskId, reviewerAgentId) => ipcRenderer.invoke('tasks:review', taskId, reviewerAgentId),
  reviseTask: (taskId, instructions) => ipcRenderer.invoke('tasks:revise', taskId, instructions),
  detectOverlaps: (projectId) => ipcRenderer.invoke('tasks:overlaps', projectId),
  synthesizeArena: (batchId, chiefAgentId) =>
    ipcRenderer.invoke('tasks:synthesizeArena', batchId, chiefAgentId),

  // Built-in Terminal
  runTerminalCommand: (command, projectId) =>
    ipcRenderer.invoke('terminal:run', command, projectId),
  sendTerminalInput: (data) => ipcRenderer.invoke('terminal:input', data),
  stopTerminalCommand: () => ipcRenderer.invoke('terminal:stop'),

  // Shared Project Memory
  listNotes: (projectId) => ipcRenderer.invoke('notes:list', projectId),
  saveNote: (projectId, key, content) => ipcRenderer.invoke('notes:save', projectId, key, content),
  deleteNote: (id) => ipcRenderer.invoke('notes:delete', id),

  // Usage & Rate-Limit History
  getUsageSnapshots: () => ipcRenderer.invoke('usage:snapshots'),
  listRateLimitEvents: (limit, agentId) => ipcRenderer.invoke('usage:events', limit, agentId),
  clearRateLimitEvents: (agentId) => ipcRenderer.invoke('usage:clearEvents', agentId),
  clearAgentCooldown: (agentId) => ipcRenderer.invoke('usage:clearCooldown', agentId),

  // Automations
  listAutomations: (projectId) => ipcRenderer.invoke('automations:list', projectId),
  saveAutomation: (auto) => ipcRenderer.invoke('automations:save', auto),
  deleteAutomation: (id) => ipcRenderer.invoke('automations:delete', id),
  runAutomationNow: (id) => ipcRenderer.invoke('automations:runNow', id),

  // Settings & App Updater
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  getUpdateStatus: () => ipcRenderer.invoke('updater:status'),
  checkAppUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadAppUpdate: () => ipcRenderer.invoke('updater:download'),
  installAppUpdate: () => ipcRenderer.invoke('updater:install'),

  // Real-time stream subscription
  onEvent: (callback) => {
    const listener = (_evt, payload) => callback(payload);
    ipcRenderer.on('xcode:event', listener);
    return () => ipcRenderer.removeListener('xcode:event', listener);
  }
});
