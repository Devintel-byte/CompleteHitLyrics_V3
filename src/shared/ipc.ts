/**
 * The complete, explicit IPC contract. Only channels listed here are registered in the main process
 * and exposed by the preload scripts. Every payload is validated with zod in the main process.
 */
import { z } from 'zod';
import type { SongCaptions } from './srt';
import type { RoundOutcome } from './scoring';
import type { Settings } from './settings';
import type { Difficulty, QuestionDraft, PackRoundDraft, ValidationIssue } from './content';
import type { RankedEntry } from './ranking';
import { QuestionDraftSchema, PackRoundDraftSchema } from './content';
import { SettingsSchema } from './settings';
export { PlayerChannels, PlayerEvents, AdminChannels, LeaderboardChannels, LeaderboardEvents } from './channels';

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

// ---------------------------------------------------------------- Player DTOs
export interface PublicBranding {
  logoUrl: string | null;
  backgroundUrl: string | null;
}

export interface DisplayInfo {
  id: number;
  label: string;
  bounds: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
  primary: boolean;
  internal: boolean;
}

/** What the dedicated leaderboard display needs to render itself. */
export interface BoardBoot {
  settings: Settings;
  branding: PublicBranding;
  competitionName: string | null;
}

export interface BoardApi {
  boot(): Promise<IpcResult<BoardBoot>>;
  board(): Promise<IpcResult<LeaderboardView>>;
  onChanged(cb: () => void): () => void;
}

export interface PendingRecovery {
  sessionId: string;
  nickname: string;
  roundsSaved: number;
  totalRounds: number;
  startedAt: string;
  reason: string;
}

export interface BootInfo {
  appVersion: string;
  settings: Settings;
  branding: PublicBranding;
  ready: boolean;
  notReadyReasons: string[];
  pendingRecovery: PendingRecovery[];
  roundCount: number;
  maxScore: number;
}

export interface PlanRound {
  roundIndex: number;
  questionVersionId: string;
  audioUrl: string;
  listeningStartMs: number;
  cutMs: number;
  revealEndMs: number;
  warmupText: string;
  difficulty: Difficulty;
  /** Visible order. The correct answer is NOT included; it is returned only after an answer is recorded. */
  options: { id: string; text: string }[];
  reveal: { songTitle: string; artist: string } | null;
  /**
   * Captions, already split and clamped in the main process. `listening` can never contain anything
   * from the cut onwards, so the renderer has no way to spoil the missing lyric even if it tried.
   * Null when the song has no caption file or captions are switched off.
   */
  captions: SongCaptions | null;
}

export interface SessionPlan {
  sessionId: string;
  nickname: string;
  settings: Settings;
  rounds: PlanRound[];
  maxScore: number;
  ranked: boolean;
}

export interface AnswerResult {
  roundIndex: number;
  outcome: RoundOutcome;
  correctOptionId: string;
  selectedOptionId: string | null;
  basePoints: number;
  speedBonus: number;
  roundScore: number;
  totalScore: number;
  responseMs: number;
}

export interface SessionSummary {
  sessionId: string;
  nickname: string;
  finalScore: number;
  correctCount: number;
  totalRounds: number;
  maxScore: number;
  performanceTitle: string | null;
  status: SessionStatus;
  rank: number | null;
}

export type SessionStatus = 'active' | 'completed' | 'abandoned' | 'interrupted';

export interface LeaderboardView {
  competitionName: string | null;
  entries: RankedEntry[];
}



export const uuid = z.string().uuid();
export const PlayerSchemas = {
  createSession: z.object({ nickname: z.string().max(200) }),
  submitAnswer: z.object({
    sessionId: uuid,
    roundIndex: z.number().int().min(0).max(50),
    selectedOptionId: uuid.nullable(),
    elapsedMs: z.number().finite().min(0).max(600000),
  }),
  confirmRound: z.object({ sessionId: uuid, roundIndex: z.number().int().min(0).max(50) }),
  interruptRound: z.object({ sessionId: uuid, roundIndex: z.number().int().min(0).max(50), reason: z.string().max(80) }),
  completeSession: z.object({ sessionId: uuid }),
  abandonSession: z.object({ sessionId: uuid, reason: z.string().max(80) }),
  reportState: z.object({ state: z.string().max(40), inSession: z.boolean() }),
  operatorResolve: z.object({
    action: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('recovery'), sessionId: uuid, decision: z.enum(['keep_interrupted', 'mark_abandoned']) }),
      z.object({ kind: z.literal('interruption'), sessionId: uuid, decision: z.enum(['continue_unranked', 'end_session']) }),
      z.object({ kind: z.literal('open_admin'), sessionId: uuid.nullable() }),
    ]),
  }),
  log: z.object({ level: z.enum(['info', 'warn', 'error']), message: z.string().max(2000) }),
};

export interface PlayerApi {
  boot(): Promise<IpcResult<BootInfo>>;
  createSession(p: z.infer<typeof PlayerSchemas.createSession>): Promise<IpcResult<SessionPlan>>;
  submitAnswer(p: z.infer<typeof PlayerSchemas.submitAnswer>): Promise<IpcResult<AnswerResult>>;
  confirmRound(p: z.infer<typeof PlayerSchemas.confirmRound>): Promise<IpcResult<{ saved: true }>>;
  interruptRound(p: z.infer<typeof PlayerSchemas.interruptRound>): Promise<IpcResult<{ recorded: boolean }>>;
  completeSession(p: z.infer<typeof PlayerSchemas.completeSession>): Promise<IpcResult<SessionSummary>>;
  abandonSession(p: z.infer<typeof PlayerSchemas.abandonSession>): Promise<IpcResult<{ done: true }>>;
  leaderboard(): Promise<IpcResult<LeaderboardView>>;
  reportState(p: z.infer<typeof PlayerSchemas.reportState>): Promise<IpcResult<null>>;
  requestAdmin(): Promise<IpcResult<null>>;
  operatorResolve(p: z.infer<typeof PlayerSchemas.operatorResolve>): Promise<IpcResult<null>>;
  log(p: z.infer<typeof PlayerSchemas.log>): Promise<IpcResult<null>>;
  onAdminRequested(cb: () => void): () => void;
  onContentChanged(cb: () => void): () => void;
  onInterrupted(cb: (reason: string) => void): () => void;
  onVisibility(cb: (onScreen: boolean) => void): () => void;
}

// ---------------------------------------------------------------- Admin DTOs
export interface MediaAssetDto {
  id: string;
  kind: 'audio' | 'image';
  originalName: string;
  mime: string;
  sizeBytes: number;
  durationMs: number | null;
  url: string;
  createdAt: string;
  referenceCount: number;
  fileExists: boolean;
}

export interface QuestionVersionDto {
  id: string;
  songId: string;
  version: number;
  status: 'draft' | 'published' | 'archived';
  draft: QuestionDraft;
  optionIds: [string, string, string];
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  issues: ValidationIssue[];
  audio: MediaAssetDto | null;
}

export interface SongListItem {
  songId: string;
  internalTitle: string;
  songTitle: string;
  artist: string;
  genre: string;
  tags: string[];
  difficulty: Difficulty;
  latestVersion: number;
  latestStatus: 'draft' | 'published' | 'archived';
  publishedVersionId: string | null;
  hasDraft: boolean;
  archived: boolean;
  issueCount: number;
  updatedAt: string;
}

export interface PackRoundDto extends PackRoundDraft {
  position: number;
  questionLabel: string | null;
}

export interface PackVersionDto {
  id: string;
  packId: string;
  version: number;
  status: 'draft' | 'published' | 'archived';
  rounds: PackRoundDto[];
  issues: ValidationIssue[];
  createdAt: string;
  publishedAt: string | null;
  isActive: boolean;
}

export interface PackListItem {
  packId: string;
  name: string;
  archived: boolean;
  versions: { id: string; version: number; status: string; isActive: boolean; roundCount: number }[];
}

export interface OverviewDto {
  appVersion: string;
  activePack: { packName: string; packVersionId: string; version: number } | null;
  ready: boolean;
  notReadyReasons: string[];
  missingMedia: { assetId: string; originalName: string }[];
  invalidContent: { label: string; issues: string[] }[];
  completedSessions: number;
  lastBackupAt: string | null;
  activeCompetition: { id: string; name: string } | null;
  dataPath: string;
  logsPath: string;
}

export interface SessionListItem {
  sessionId: string;
  nickname: string;
  status: SessionStatus;
  startedAt: string;
  finishedAt: string | null;
  finalScore: number | null;
  correctCount: number | null;
  roundCount: number;
  competitionName: string | null;
  excluded: boolean;
}

export interface SessionDetail extends SessionListItem {
  settings: Settings;
  packVersionId: string;
  interruption: unknown;
  exclusionReason: string | null;
  totalAnswerMs: number | null;
  rounds: {
    roundIndex: number;
    questionLabel: string;
    questionVersionId: string;
    options: { id: string; text: string; correct: boolean }[];
    selectedOptionId: string | null;
    outcome: RoundOutcome | null;
    responseMs: number | null;
    basePoints: number | null;
    speedBonus: number | null;
    roundScore: number | null;
  }[];
}

export interface CompetitionDto {
  id: string;
  name: string;
  status: 'active' | 'closed';
  startedAt: string;
  closedAt: string | null;
  config: Record<string, unknown>;
  sessionCount: number;
}

export interface OperationReport {
  ok: boolean;
  message: string;
  details?: string[];
  path?: string;
}

export const SessionFilterSchema = z.object({
  search: z.string().max(100).default(''),
  status: z.enum(['all', 'active', 'completed', 'abandoned', 'interrupted']).default('all'),
  from: z.string().max(40).nullable().default(null),
  to: z.string().max(40).nullable().default(null),
  limit: z.number().int().min(1).max(5000).default(500),
});
export type SessionFilter = z.input<typeof SessionFilterSchema>;

export const AdminSchemas = {
  songList: z.object({ search: z.string().max(100), status: z.enum(['all', 'draft', 'published', 'archived']), difficulty: z.enum(['all', 'easy', 'medium', 'hard', 'hardest']) }),
  id: z.object({ id: uuid }),
  createSong: z.object({ draft: QuestionDraftSchema }),
  saveDraft: z.object({ versionId: uuid, draft: QuestionDraftSchema }),
  createPack: z.object({ name: z.string().trim().min(1).max(80) }),
  savePackDraft: z.object({ packVersionId: uuid, rounds: z.array(PackRoundDraftSchema).max(10) }),
  settings: z.object({ settings: SettingsSchema }),
  sessionFilter: SessionFilterSchema,
  exclude: z.object({ sessionId: uuid, excluded: z.boolean(), reason: z.string().max(200) }),
  startCompetition: z.object({ name: z.string().trim().min(1).max(80) }),
  confirm: z.object({ confirm: z.literal(true) }),
  /** null merges nothing: the package arrives as its own new pack. */
  importPack: z.object({ mergeIntoPackId: uuid.nullable() }),
  importImage: z.object({ purpose: z.enum(['logo', 'background']) }),
  cleanup: z.object({ dryRun: z.boolean() }),
  exportPack: z.object({ packVersionId: uuid }),
};



export interface AdminApi {
  overview(): Promise<IpcResult<OverviewDto>>;
  mediaImportAudio(): Promise<IpcResult<MediaAssetDto | null>>;
  /** Reads a .srt from disk and returns its text plus any parse warnings. Null when cancelled. */
  captionsImport(): Promise<IpcResult<{ name: string; srt: string; cueCount: number; warnings: string[] } | null>>;
  mediaImportImage(p: { purpose: 'logo' | 'background' }): Promise<IpcResult<MediaAssetDto | null>>;
  mediaList(): Promise<IpcResult<MediaAssetDto[]>>;
  mediaCleanup(p: { dryRun: boolean }): Promise<IpcResult<OperationReport>>;
  songsList(p: z.infer<typeof AdminSchemas.songList>): Promise<IpcResult<SongListItem[]>>;
  songsGet(p: { id: string }): Promise<IpcResult<{ songId: string; internalTitle: string; archived: boolean; versions: QuestionVersionDto[] }>>;
  songsCreate(p: { draft: QuestionDraft }): Promise<IpcResult<QuestionVersionDto>>;
  songsSaveDraft(p: { versionId: string; draft: QuestionDraft }): Promise<IpcResult<QuestionVersionDto>>;
  songsNewDraft(p: { id: string }): Promise<IpcResult<QuestionVersionDto>>;
  songsDuplicate(p: { id: string }): Promise<IpcResult<QuestionVersionDto>>;
  songsPublish(p: { id: string }): Promise<IpcResult<QuestionVersionDto>>;
  songsArchive(p: { id: string }): Promise<IpcResult<null>>;
  songsUnarchive(p: { id: string }): Promise<IpcResult<null>>;
  songsDelete(p: { id: string }): Promise<IpcResult<null>>;
  songsDeleteDraft(p: { id: string }): Promise<IpcResult<null>>;
  packsList(): Promise<IpcResult<PackListItem[]>>;
  packsGet(p: { id: string }): Promise<IpcResult<{ packId: string; name: string; versions: PackVersionDto[] }>>;
  packsCreate(p: { name: string }): Promise<IpcResult<PackVersionDto>>;
  packsSaveDraft(p: { packVersionId: string; rounds: PackRoundDraft[] }): Promise<IpcResult<PackVersionDto>>;
  packsNewDraft(p: { id: string }): Promise<IpcResult<PackVersionDto>>;
  packsPublish(p: { id: string }): Promise<IpcResult<PackVersionDto>>;
  packsActivate(p: { id: string }): Promise<IpcResult<null>>;
  packsArchive(p: { id: string }): Promise<IpcResult<null>>;
  publishedQuestions(): Promise<IpcResult<{ id: string; songId: string; label: string; difficulty: Difficulty; version: number }[]>>;
  settingsGet(): Promise<IpcResult<Settings>>;
  settingsUpdate(p: { settings: Settings }): Promise<IpcResult<{ settings: Settings; competitionRolled: boolean }>>;
  settingsReset(p: { confirm: true }): Promise<IpcResult<Settings>>;
  sessionsList(p: SessionFilter): Promise<IpcResult<SessionListItem[]>>;
  sessionsGet(p: { id: string }): Promise<IpcResult<SessionDetail>>;
  sessionsExportCsv(p: SessionFilter): Promise<IpcResult<OperationReport>>;
  sessionsSetExcluded(p: { sessionId: string; excluded: boolean; reason: string }): Promise<IpcResult<null>>;
  competitionsList(): Promise<IpcResult<CompetitionDto[]>>;
  competitionsStart(p: { name: string }): Promise<IpcResult<CompetitionDto>>;
  competitionsLeaderboard(p: { id: string }): Promise<IpcResult<LeaderboardView>>;
  backupCreate(): Promise<IpcResult<OperationReport>>;
  backupRestore(p: { confirm: true }): Promise<IpcResult<OperationReport>>;
  contentExport(p: { packVersionId: string }): Promise<IpcResult<OperationReport>>;
  contentImport(p: { mergeIntoPackId: string | null }): Promise<IpcResult<OperationReport>>;
  displaysList(): Promise<IpcResult<DisplayInfo[]>>;
  /** Re-applies the saved screen assignment: moves the game window and opens or closes the board. */
  screensApply(): Promise<IpcResult<{ gameDisplay: string; leaderboardDisplay: string | null }>>;
  launchGame(): Promise<IpcResult<null>>;
  quitApp(p: { confirm: true }): Promise<IpcResult<null>>;
  openLogs(): Promise<IpcResult<null>>;
}
