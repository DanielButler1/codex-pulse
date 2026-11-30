import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { Readable } from "node:stream";
import { Decompress as ZstdDecompress } from "fzstd";
import type { ModelUsageRollup, UsageDatabase } from "../db";
import { resolveCodexHome } from "./codex-auth.ts";
import { estimateModelCostUsd } from "../../../shared/model-pricing.ts";

const FIVE_MINUTES_MS = 5 * 60 * 1000;
// Increment whenever parsing, bucketing, or pricing semantics change. Existing
// rows are rebuilt automatically so cached totals never mix algorithms.
export const MODEL_USAGE_INDEX_VERSION = "6";

type TokenTotals = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
};

type RolloutFile = { filePath: string; sizeBytes: number; modifiedAt: number };

const inflightUpdates = new WeakMap<UsageDatabase, Promise<void>>();

export async function updateModelUsageRollups(
  db: UsageDatabase,
  signal?: AbortSignal,
  onProgress?: (processedFiles: number, totalFiles: number) => void,
  indexVersion = MODEL_USAGE_INDEX_VERSION,
): Promise<void> {
  const inflight = inflightUpdates.get(db);
  if (inflight) {
    await inflight;
    throwIfAborted(signal);
    return;
  }
  const update = performModelUsageRollupUpdate(db, signal, onProgress, indexVersion);
  inflightUpdates.set(db, update);
  try {
    await update;
  } finally {
    if (inflightUpdates.get(db) === update) inflightUpdates.delete(db);
  }
}

async function performModelUsageRollupUpdate(
  db: UsageDatabase,
  signal?: AbortSignal,
  onProgress?: (processedFiles: number, totalFiles: number) => void,
  indexVersion = MODEL_USAGE_INDEX_VERSION,
): Promise<void> {
  db.ensureModelUsageIndexVersion(indexVersion);
  const files = findRolloutFiles();
  const existingPaths = new Set(files.map((file) => file.filePath));
  const states = db.getModelUsageFileStates();
  const changed = files.filter((file) => {
    const state = states.get(file.filePath);
    if (state && state.sizeBytes === file.sizeBytes && state.modifiedAt === file.modifiedAt) return false;
    const failure = unreadableFiles.get(file.filePath);
    return !failure || failure.sizeBytes !== file.sizeBytes || failure.modifiedAt !== file.modifiedAt;
  });

  onProgress?.(0, changed.length);
  for (let index = 0; index < changed.length; index += 1) {
    throwIfAborted(signal);
    const file = changed[index];
    let rollups: ModelUsageRollup[];
    try {
      rollups = await parseRolloutFile(file.filePath, signal);
    } catch (error) {
      if (isAbortError(error)) throw error;
      // One unreadable rollout must not stop the rest of the index (or the
      // missing-file cleanup below) from running. Remember it so it is only
      // retried when the file changes.
      unreadableFiles.set(file.filePath, { sizeBytes: file.sizeBytes, modifiedAt: file.modifiedAt });
      console.warn(`Skipping unreadable Codex rollout ${file.filePath}:`, error);
      onProgress?.(index + 1, changed.length);
      continue;
    }
    unreadableFiles.delete(file.filePath);
    throwIfAborted(signal);
    db.replaceModelUsageFile(file, rollups);
    onProgress?.(index + 1, changed.length);
  }
  throwIfAborted(signal);
  // Keep what was already counted for sessions whose current file can't be
  // read, e.g. usage indexed from a plain rollout that Codex then compressed.
  for (const filePath of unreadableFiles.keys()) {
    if (!existingPaths.has(filePath)) { unreadableFiles.delete(filePath); continue; }
    if (filePath.endsWith(COMPRESSED_SUFFIX)) existingPaths.add(filePath.slice(0, -".zst".length));
  }
  db.removeMissingModelUsageFiles(existingPaths);
}

// Rollouts that failed to parse, by path, with the size and mtime they failed at.
const unreadableFiles = new Map<string, { sizeBytes: number; modifiedAt: number }>();

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

async function parseRolloutFile(filePath: string, signal?: AbortSignal): Promise<ModelUsageRollup[]> {
  const buckets = new Map<string, ModelUsageRollup>();
  const turnIdToModel = new Map<string, string>();
  const countedTurns = new Set<string>();
  let currentModel = "unknown";
  // Resumed Codex Desktop sessions replay the parent thread's history (including
  // historical token_count events) before the first turn_context. Those events
  // carry no model information and duplicate usage already recorded in the
  // original rollout file, so they must not be attributed.
  let sawTurnContext = false;
  let previousTotalTokens: TokenTotals | null = null;
  const input = openRolloutFile(filePath);
  const lines = readline.createInterface({ input, crlfDelay: Infinity });

  try {
    for await (const line of lines) {
      throwIfAborted(signal);
      const event = toObject(safeJsonParse(line));
      if (!event) continue;
      const timestampMs = parseTimestampMs(event.timestamp);
      if (timestampMs <= 0) continue;
      const payload = toObject(event.payload);

      if (event.type === "turn_context" && payload) {
        sawTurnContext = true;
        const model = normalizeModel(payload.model);
        const turnId = typeof payload.turn_id === "string" ? payload.turn_id : null;
        if (turnId) turnIdToModel.set(turnId, model);
        currentModel = model;
        if (turnId && !countedTurns.has(turnId)) {
          countedTurns.add(turnId);
          ensureBucket(buckets, timestampMs, model).requests += 1;
        }
        continue;
      }

      if (event.type !== "event_msg" || !payload || payload.type !== "token_count") continue;
      const info = toObject(payload.info);
      const currentTotals = extractTokenTotals(info?.total_token_usage);
      if (!currentTotals) continue;
      // Count only growth past the highest cumulative total seen so far. When an
      // older session is resumed, its counter can restart lower and climb back
      // through values that were already counted; counting every climb
      // multiplied some sessions' usage many times over.
      let delta: TokenTotals;
      if (!previousTotalTokens) {
        delta = extractTokenTotals(info?.last_token_usage) ?? emptyTokenTotals();
        previousTotalTokens = currentTotals;
      } else if (currentTotals.totalTokens > previousTotalTokens.totalTokens) {
        delta = subtractTokenTotals(currentTotals, previousTotalTokens);
        previousTotalTokens = currentTotals;
      } else {
        delta = emptyTokenTotals();
      }
      if (!sawTurnContext) continue;
      if (delta.totalTokens <= 0) continue;
      const turnId = typeof payload.turn_id === "string" ? payload.turn_id : null;
      const model = normalizeModel((turnId ? turnIdToModel.get(turnId) : null) ?? currentModel);
      const bucket = ensureBucket(buckets, timestampMs, model);
      bucket.inputTokens += delta.inputTokens;
      bucket.cachedInputTokens += delta.cachedInputTokens;
      bucket.outputTokens += delta.outputTokens;
      bucket.reasoningOutputTokens += delta.reasoningOutputTokens;
      bucket.totalTokens += delta.totalTokens;
      bucket.estimatedCostUsd += estimateModelCostUsd(model, delta, timestampMs);
    }
  } finally {
    lines.close();
    input.destroy();
  }
  return [...buckets.values()];
}

const COMPRESSED_SUFFIX = ".jsonl.zst";

// Codex compresses older rollouts in place (rollout-*.jsonl -> rollout-*.jsonl.zst).
// Compressed files must be read too: otherwise their usage is never counted, and
// usage already indexed from the plain file is dropped as "missing" once Codex
// compresses it.
function openRolloutFile(filePath: string): Readable {
  if (!filePath.endsWith(COMPRESSED_SUFFIX)) return fs.createReadStream(filePath, { encoding: "utf8" });
  return Readable.from(decompressRolloutChunks(filePath));
}

// Streams a compressed rollout as text chunks: long sessions can expand to
// hundreds of MB, more than fits in a single string.
async function* decompressRolloutChunks(filePath: string): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let pending: string[] = [];
  const decompressor = new ZstdDecompress((chunk) => { pending.push(decoder.decode(chunk, { stream: true })); });
  const input = fs.createReadStream(filePath);
  try {
    for await (const chunk of input) {
      decompressor.push(chunk as Buffer);
      if (pending.length) { yield pending.join(""); pending = []; }
    }
    decompressor.push(new Uint8Array(0), true);
    pending.push(decoder.decode());
    yield pending.join("");
  } finally {
    input.destroy();
  }
}

function findRolloutFiles(): RolloutFile[] {
  const home = resolveCodexHome();
  const queue = [path.join(home, "sessions"), path.join(home, "archived_sessions")];
  const files: RolloutFile[] = [];
  while (queue.length > 0) {
    const current = queue.pop()!;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) { queue.push(fullPath); continue; }
      if (!entry.isFile() || !entry.name.startsWith("rollout-")) continue;
      if (!entry.name.endsWith(".jsonl") && !entry.name.endsWith(COMPRESSED_SUFFIX)) continue;
      try {
        const stat = fs.statSync(fullPath);
        files.push({ filePath: fullPath, sizeBytes: stat.size, modifiedAt: stat.mtimeMs });
      } catch { /* File may have been archived during discovery. */ }
    }
  }
  // While Codex is compressing a rollout, both copies can exist briefly; count
  // the session once, from the plain file.
  const plainSessions = new Set(files.filter((file) => file.filePath.endsWith(".jsonl")).map((file) => sessionKey(file.filePath)));
  return files.filter((file) => !file.filePath.endsWith(COMPRESSED_SUFFIX) || !plainSessions.has(sessionKey(file.filePath)));
}

function sessionKey(filePath: string): string {
  const name = path.basename(filePath);
  return name.endsWith(COMPRESSED_SUFFIX) ? name.slice(0, -COMPRESSED_SUFFIX.length) : name.slice(0, -".jsonl".length);
}

function ensureBucket(map: Map<string, ModelUsageRollup>, timestamp: number, model: string): ModelUsageRollup {
  const bucketStart = Math.floor(timestamp / FIVE_MINUTES_MS) * FIVE_MINUTES_MS;
  const key = `${bucketStart}:${model}`;
  const existing = map.get(key);
  if (existing) return existing;
  const created: ModelUsageRollup = {
    bucketStart, model, requests: 0, inputTokens: 0, cachedInputTokens: 0,
    outputTokens: 0, reasoningOutputTokens: 0, totalTokens: 0, estimatedCostUsd: 0,
  };
  map.set(key, created);
  return created;
}

function extractTokenTotals(value: unknown): TokenTotals | null {
  const object = toObject(value);
  if (!object) return null;
  return {
    inputTokens: counter(object.input_tokens), cachedInputTokens: counter(object.cached_input_tokens),
    outputTokens: counter(object.output_tokens), reasoningOutputTokens: counter(object.reasoning_output_tokens),
    totalTokens: counter(object.total_tokens),
  };
}

function subtractTokenTotals(current: TokenTotals, previous: TokenTotals): TokenTotals {
  return {
    inputTokens: Math.max(0, current.inputTokens - previous.inputTokens),
    cachedInputTokens: Math.max(0, current.cachedInputTokens - previous.cachedInputTokens),
    outputTokens: Math.max(0, current.outputTokens - previous.outputTokens),
    reasoningOutputTokens: Math.max(0, current.reasoningOutputTokens - previous.reasoningOutputTokens),
    totalTokens: Math.max(0, current.totalTokens - previous.totalTokens),
  };
}

function emptyTokenTotals(): TokenTotals { return { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, totalTokens: 0 }; }
function counter(value: unknown): number { const number = Number(value); return Number.isFinite(number) ? Math.max(0, Math.trunc(number)) : 0; }
function normalizeModel(value: unknown): string { return typeof value === "string" && value.trim() ? value.trim() : "unknown"; }
function parseTimestampMs(value: unknown): number { const parsed = typeof value === "string" ? Date.parse(value) : NaN; return Number.isFinite(parsed) ? parsed : 0; }
function safeJsonParse(value: string): unknown { try { return JSON.parse(value); } catch { return null; } }
function toObject(value: unknown): Record<string, unknown> | null { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null; }
function throwIfAborted(signal?: AbortSignal): void { if (signal?.aborted) throw new DOMException("Model usage indexing cancelled", "AbortError"); }
