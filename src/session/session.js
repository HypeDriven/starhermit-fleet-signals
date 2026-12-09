/**
 * Session layer: wraps the rules engine for one match.
 * Owns undo snapshots, the AI driver, the replay envelope, elapsed time
 * and result computation. Never renders; UI consumes events + snapshots.
 */
import * as E from '../rules/engine.js';
import { chooseCommand, suggestTarget } from '../rules/ai.js';
import { makeRng } from '../rules/rng.js';

// The clock elapsed time is measured on (Date.now by default; the engine
// client runs it on the game clock, which pauses while suspended and is
// deterministic in checks).
let clock = () => Date.now();
export function setSessionClock(fn) { clock = typeof fn === 'function' ? fn : () => Date.now(); }

export class GameSession {
  /**
   * @param {object} opts
   * @param {object} opts.config      engine createMatch config
   * @param {string} opts.mode        learn|journey|daily|practice|challenge|hosted
   * @param {object} [opts.assists]   { undo:bool, hints:bool }
   * @param {string} [opts.localPlayerId] primary human seat
   */
  constructor(opts) {
    this.config = opts.config;
    this.mode = opts.mode || 'practice';
    this.assists = { undo: false, hints: true, ...(opts.assists || {}) };
    this.localPlayerId = opts.localPlayerId || (opts.config.players[0] && opts.config.players[0].id);
    this.state = E.createMatch(opts.config);
    this.undoStack = [];
    this.replay = E.createReplayEnvelope(opts.config);
    this.replay.initialHash = E.hashState(this.state);
    this.aiStreams = new Map();
    this.startedAt = null;   // ms, set when battle begins
    this.finishedAt = null;
    this.elapsedCarry = 0;
    this.lastEvents = [];
  }

  /** Apply a command; assigns a command id; records replay + undo. */
  command(cmd) {
    if (!cmd.id) cmd.id = E.makeCommandId(this.mode);
    const wasBattle = this.state.phase === 'battle';
    const snapshot = wasBattle && this.assists.undo && !this.state.players.find((p) => p.id === cmd.playerId)?.isAI
      ? E.serializeState(this.state) : null;
    const { events, duplicate } = E.applyCommand(this.state, cmd);
    if (snapshot && !duplicate) {
      this.undoStack.push({ snapshot, replayLength: this.replay.commands.length });
      if (this.undoStack.length > 64) this.undoStack.shift();
    }
    if (!duplicate) E.recordReplayStep(this.replay, cmd, this.state);
    if (!wasBattle && this.state.phase === 'battle' && this.startedAt === null) {
      this.startedAt = clock();
    }
    if (this.state.phase === 'finished' && this.finishedAt === null) {
      this.finishedAt = clock();
    }
    this.lastEvents = events;
    return { events, duplicate: !!duplicate };
  }

  /** True when the current actor (or an unplaced one) is AI-controlled. */
  needsAI() {
    const s = this.state;
    if (s.phase === 'finished') return false;
    if (s.phase === 'placement') {
      return s.players.some((p) => p.isAI && !p.placed && p.alive);
    }
    const cur = E.currentPlayer(s);
    return !!(cur && cur.isAI && cur.alive);
  }

  /** Execute one AI command. Returns {events} or null. */
  stepAI() {
    const s = this.state;
    if (s.phase === 'placement') {
      const p = s.players.find((q) => q.isAI && !q.placed && q.alive);
      if (!p) return null;
      return this.command({ type: 'auto-place', playerId: p.id });
    }
    const cur = E.currentPlayer(s);
    if (!cur || !cur.isAI || !cur.alive) return null;
    const stream = this.aiStreamFor(cur.id);
    const cmd = chooseCommand(s, cur.id, stream);
    if (!cmd) return null;
    return this.command(cmd);
  }

  aiStreamFor(playerId) {
    if (!this.aiStreams.has(playerId)) {
      this.aiStreams.set(playerId, makeRng(E.hashState({ a: this.config.seed, b: playerId }) + playerId));
    }
    return this.aiStreams.get(playerId);
  }

  hint(playerId, reserved = []) {
    if (!this.assists.hints) return null;
    return suggestTarget(this.state, playerId, reserved);
  }

  /** Practice assist: revert to the snapshot before the last human command. */
  undo() {
    if (!this.canUndo()) return false;
    const entry = this.undoStack.pop();
    this.state = E.deserializeState(typeof entry === 'string' ? entry : entry.snapshot);
    const replayLength = typeof entry === 'string'
      ? this.replay.stateHashes.map((step) => step.hash).lastIndexOf(E.hashState(this.state)) + 1
      : entry.replayLength;
    if (replayLength > 0) {
      this.replay.commands.length = replayLength;
      this.replay.stateHashes.length = replayLength;
    }
    this.lastEvents = [];
    return true;
  }

  canUndo() {
    if (!this.assists.undo || this.state.phase !== 'battle') return false;
    const entry = this.undoStack[this.undoStack.length - 1];
    return typeof entry === 'string' ? E.deserializeState(entry).phase === 'battle' : !!entry;
  }

  elapsedMs() {
    if (this.startedAt === null) return 0;
    const end = this.finishedAt !== null ? this.finishedAt : clock();
    return this.elapsedCarry + (end - this.startedAt);
  }

  /** Full results table with component breakdowns and stars. */
  results(par) {
    return this.state.players.map((p) => {
      const score = E.scoreMatch(this.state, p.id);
      return {
        playerId: p.id,
        name: p.name,
        isAI: p.isAI,
        ...score,
        stars: E.starRating({ won: score.won, shotsUsed: score.shotsUsed, accuracy: score.accuracy, par }),
        elapsedMs: this.elapsedMs(),
      };
    });
  }

  /** Medals earned by one player this match (replayed from the command log). */
  medals(playerId = this.localPlayerId) {
    return E.matchMedals(this.config, this.replay, playerId);
  }

  serialize() {
    return JSON.stringify({
      config: this.config,
      mode: this.mode,
      assists: this.assists,
      localPlayerId: this.localPlayerId,
      state: E.serializeState(this.state),
      undoStack: this.undoStack,
      replay: this.replay,
      elapsedCarry: this.elapsedMs(),
    });
  }

  static restore(json) {
    const data = typeof json === 'string' ? JSON.parse(json) : json;
    const session = new GameSession({
      config: data.config, mode: data.mode, assists: data.assists, localPlayerId: data.localPlayerId,
    });
    session.state = E.deserializeState(data.state);
    session.undoStack = data.undoStack || [];
    session.replay = data.replay;
    session.elapsedCarry = data.elapsedCarry || 0;
    if (session.state.phase === 'battle') session.startedAt = clock();
    if (session.state.phase === 'finished') session.finishedAt = clock();
    return session;
  }
}
