/** IPC channel allow-list. Kept free of runtime dependencies so the sandboxed preload stays tiny. */
export const PlayerChannels = {
  boot: 'player:boot',
  createSession: 'player:session:create',
  submitAnswer: 'player:session:answer',
  confirmRound: 'player:session:confirm-round',
  interruptRound: 'player:session:interrupt',
  completeSession: 'player:session:complete',
  abandonSession: 'player:session:abandon',
  reportState: 'player:report-state',
  requestAdmin: 'player:request-admin',
  operatorResolve: 'player:operator:resolve',
  log: 'player:log',
} as const;

export const PlayerEvents = {
  adminRequested: 'player:event:admin-requested',
  contentChanged: 'player:event:content-changed',
  /** Sent only for a real interruption: system sleep or screen lock. Never for losing focus. */
  interrupted: 'player:event:interrupted',
  /**
   * Whether the booth window is actually on screen. Chromium keeps `document.visibilityState` at
   * "visible" for a minimised window when background throttling is off, so the main process is the
   * only reliable source.
   */
  visibility: 'player:event:visibility',
} as const;

export const AdminChannels = {
  overview: 'admin:overview',
  mediaImportAudio: 'admin:media:import-audio',
  captionsImport: 'admin:media:import-captions',
  mediaImportImage: 'admin:media:import-image',
  mediaList: 'admin:media:list',
  mediaCleanup: 'admin:media:cleanup',
  songsList: 'admin:songs:list',
  songsGet: 'admin:songs:get',
  songsCreate: 'admin:songs:create',
  songsSaveDraft: 'admin:songs:save-draft',
  songsNewDraft: 'admin:songs:new-draft',
  songsDuplicate: 'admin:songs:duplicate',
  songsPublish: 'admin:songs:publish',
  songsArchive: 'admin:songs:archive',
  songsUnarchive: 'admin:songs:unarchive',
  songsDelete: 'admin:songs:delete',
  songsDeleteDraft: 'admin:songs:delete-draft',
  packsList: 'admin:packs:list',
  packsGet: 'admin:packs:get',
  packsCreate: 'admin:packs:create',
  packsSaveDraft: 'admin:packs:save-draft',
  packsNewDraft: 'admin:packs:new-draft',
  packsPublish: 'admin:packs:publish',
  packsActivate: 'admin:packs:activate',
  packsDeactivate: 'admin:packs:deactivate',
  packsArchive: 'admin:packs:archive',
  publishedQuestions: 'admin:packs:published-questions',
  settingsGet: 'admin:settings:get',
  settingsUpdate: 'admin:settings:update',
  settingsReset: 'admin:settings:reset',
  sessionsList: 'admin:sessions:list',
  sessionsGet: 'admin:sessions:get',
  sessionsExportCsv: 'admin:sessions:export-csv',
  backupCreate: 'admin:backup:create',
  backupRestore: 'admin:backup:restore',
  contentExport: 'admin:content:export',
  contentImport: 'admin:content:import',
  displaysList: 'admin:system:displays',
  screensApply: 'admin:system:screens-apply',
  launchGame: 'admin:system:launch-game',
  quitApp: 'admin:system:quit',
  openLogs: 'admin:system:open-logs',
} as const;
