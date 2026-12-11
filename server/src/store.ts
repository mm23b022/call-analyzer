import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { del, get, list, put } from '@vercel/blob';
import { config } from './config';
import type { CallRecord } from './types';

const useBlob = Boolean(process.env.BLOB_READ_WRITE_TOKEN);

const callsDir = path.join(config.dataDir, 'calls');
const audioDir = path.join(config.dataDir, 'audio');
const tmpDir = path.join(config.dataDir, 'tmp');
const auditFile = path.join(config.dataDir, 'audit.log');

fs.mkdirSync(tmpDir, { recursive: true });
if (!useBlob) {
  for (const d of [callsDir, audioDir]) fs.mkdirSync(d, { recursive: true });
}

export const paths = { callsDir, audioDir, tmpDir };

const cache = new Map<string, CallRecord>();
if (!useBlob) {
  for (const f of fs.readdirSync(callsDir)) {
    if (!f.endsWith('.json')) continue;
    try {
      const rec = JSON.parse(fs.readFileSync(path.join(callsDir, f), 'utf8')) as CallRecord;
      // A server restart interrupts any running analysis.
      if (rec.status === 'processing') {
        rec.status = 'error';
        rec.error = { stage: rec.stage, message: 'The server restarted during analysis. Please run it again.' };
      }
      cache.set(rec.id, rec);
    } catch {
      /* skip broken file */
    }
  }
}

export const newId = () => crypto.randomUUID().slice(0, 13).replace('-', '');

export async function listCalls(): Promise<CallRecord[]> {
  if (!useBlob) {
    return [...cache.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  const records: CallRecord[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: 'calls/', cursor });
    const batch = await Promise.all(
      page.blobs
        .filter((b) => b.pathname.endsWith('.json'))
        .map(async (b) => {
          try {
            const res = await get(b.pathname, { access: 'private', useCache: false });
            if (!res || res.statusCode !== 200 || !res.stream) return null;
            return JSON.parse(await new Response(res.stream).text()) as CallRecord;
          } catch {
            return null;
          }
        }),
    );
    for (const r of batch) {
      if (r) records.push(r);
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getCall(id: string): Promise<CallRecord | null> {
  if (!useBlob) {
    return cache.get(id) ?? null;
  }
  try {
    const res = await get(`calls/${id}.json`, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return JSON.parse(await new Response(res.stream).text()) as CallRecord;
  } catch {
    return null;
  }
}

export async function saveCall(rec: CallRecord): Promise<CallRecord> {
  rec.updatedAt = new Date().toISOString();
  if (useBlob) {
    await put(`calls/${rec.id}.json`, JSON.stringify(rec, null, 2), {
      access: 'private',
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: 'application/json',
    });
    return rec;
  }
  cache.set(rec.id, rec);
  const file = path.join(callsDir, `${rec.id}.json`);
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(rec, null, 2));
  await fsp.rename(tmp, file);
  return rec;
}

export function audioPath(rec: CallRecord) {
  return rec.audioFile ? path.join(audioDir, rec.audioFile) : null;
}

export async function saveAudioFromPath(audioFile: string, srcPath: string, mimeType: string) {
  if (useBlob) {
    const buf = await fsp.readFile(srcPath);
    await put(`audio/${audioFile}`, buf, {
      access: 'private',
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: mimeType || 'audio/mpeg',
    });
    return;
  }
  await fsp.copyFile(srcPath, path.join(audioDir, audioFile));
}

export async function readAudio(rec: CallRecord): Promise<{ path?: string; stream?: Readable; contentType: string } | null> {
  if (!rec.audioFile || rec.audioDeleted) return null;
  if (!useBlob) {
    const p = path.join(audioDir, rec.audioFile);
    if (!fs.existsSync(p)) return null;
    return { path: p, contentType: rec.mimeType || 'audio/mpeg' };
  }
  try {
    const res = await get(`audio/${rec.audioFile}`, { access: 'private' });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return { stream: Readable.fromWeb(res.stream as any), contentType: res.blob.contentType || rec.mimeType || 'audio/mpeg' };
  } catch {
    return null;
  }
}

export async function withLocalAudioFile<T>(rec: CallRecord, fn: (localPath: string) => Promise<T>): Promise<T> {
  if (!rec.audioFile || rec.audioDeleted) {
    throw new Error('The audio file is no longer available (it may have been deleted for privacy).');
  }
  if (!useBlob) {
    return fn(path.join(audioDir, rec.audioFile));
  }
  const res = await get(`audio/${rec.audioFile}`, { access: 'private' });
  if (!res || res.statusCode !== 200 || !res.stream) {
    throw new Error('The audio file is no longer available (it may have been deleted for privacy).');
  }
  const tmpFile = path.join(tmpDir, `${Date.now()}-${path.basename(rec.audioFile)}`);
  await fsp.writeFile(tmpFile, Buffer.from(await new Response(res.stream).arrayBuffer()));
  try {
    return await fn(tmpFile);
  } finally {
    await fsp.rm(tmpFile, { force: true }).catch(() => {});
  }
}

export async function deleteAudio(rec: CallRecord) {
  if (rec.audioFile) {
    if (useBlob) {
      await del(`audio/${rec.audioFile}`).catch(() => {});
    } else {
      await fsp.rm(path.join(audioDir, rec.audioFile), { force: true });
    }
  }
  rec.audioDeleted = true;
  rec.audioFile = null;
}

export async function deleteCall(id: string, reason: string) {
  const rec = await getCall(id);
  if (!rec) return false;
  await deleteAudio(rec);
  if (useBlob) {
    await del(`calls/${id}.json`).catch(() => {});
  } else {
    await fsp.rm(path.join(callsDir, `${id}.json`), { force: true });
    cache.delete(id);
  }
  await audit({ action: 'delete', callId: id, reason });
  return true;
}

/** Append-only audit log. Holds decisions and actions, never transcript text or audio. */
export async function audit(entry: Record<string, unknown>) {
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
  if (useBlob) {
    console.log(JSON.stringify({ audit: true, ...entry }));
    return;
  }
  await fsp.appendFile(auditFile, line + '\n');
}

/** Deletes calls (record + audio) older than RETENTION_DAYS. Runs at start and every hour. */
export async function sweepRetention() {
  if (config.retentionDays <= 0 || useBlob) return 0;
  const cutoff = Date.now() - config.retentionDays * 86400000;
  let n = 0;
  for (const rec of [...cache.values()]) {
    if (new Date(rec.createdAt).getTime() < cutoff && rec.status !== 'processing') {
      await deleteCall(rec.id, `retention (${config.retentionDays} days)`);
      n++;
    }
  }
  // Clean leftover uploads in tmp older than an hour
  for (const f of await fsp.readdir(tmpDir)) {
    const p = path.join(tmpDir, f);
    const st = await fsp.stat(p).catch(() => null);
    if (st && Date.now() - st.mtimeMs > 3600_000) await fsp.rm(p, { force: true });
  }
  return n;
}
