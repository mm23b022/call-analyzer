// server/src/app.ts
import fs10 from "node:fs";
import path9 from "node:path";
import express2 from "express";

// server/src/config.ts
import "dotenv/config";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
var here = path.dirname(fileURLToPath(import.meta.url));
var relRoot = path.resolve(here, "..", "..");
var ROOT = fs.existsSync(path.join(relRoot, "prompts")) ? relRoot : process.cwd();
dotenv.config({ path: path.join(ROOT, ".env") });
var num = (v, d) => v !== void 0 && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : d;
var list = (v, d) => v === void 0 ? d : v.split(",").map((x) => x.trim()).filter(Boolean);
var toGemini = (m) => m.trim().replace(/^(models|google)\//, "");
var isGemini = (m) => /^gemini-/.test(m);
var gm = (v, d) => v && isGemini(toGemini(v)) ? toGemini(v) : d;
var gms = (v, d) => v === void 0 ? d : list(v, d).map(toGemini).filter(isGemini);
var bool = (v, d) => v === void 0 || v === "" ? d : ["1", "true", "yes", "on"].includes(v.toLowerCase());
var config = {
  port: num(process.env.PORT, 8787),
  // The only AI key. Used for every AI step, on the server only.
  geminiKey: process.env.GEMINI_API_KEY ?? "",
  geminiBaseUrl: (process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta/openai").replace(/\/$/, ""),
  appUrl: process.env.APP_PUBLIC_URL ?? (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:5173"),
  // Speech-to-text: Gemini hears the audio and writes the transcript (same key as every other step)
  transcriptionModel: gm(process.env.TRANSCRIPTION_MODEL, "gemini-3.1-flash-lite"),
  transcriptionFallbacks: gms(process.env.TRANSCRIPTION_FALLBACK_MODELS, ["gemini-3.5-flash-lite"]),
  transcriptionTimeoutMs: num(process.env.TRANSCRIPTION_TIMEOUT_MS, 18e4),
  // Speaker role identification and conversation analysis
  speakerModel: gm(process.env.SPEAKER_MODEL, "gemini-3.5-flash-lite"),
  speakerFallbacks: gms(process.env.SPEAKER_FALLBACK_MODELS, ["gemini-3.1-flash-lite"]),
  analysisModel: gm(process.env.ANALYSIS_MODEL, "gemini-3.8-flash"),
  analysisFallbacks: gms(process.env.ANALYSIS_FALLBACK_MODELS, ["gemini-3.6-flash"]),
  llmTimeoutMs: num(process.env.LLM_TIMEOUT_MS, 9e4),
  llmMaxRetries: num(process.env.LLM_MAX_RETRIES, 2),
  confidenceThreshold: num(process.env.CONFIDENCE_THRESHOLD, 0.7),
  policyFile: path.resolve(ROOT, process.env.POLICY_FILE ?? "policy/cancellation-policy.md"),
  promptsDir: path.join(ROOT, "prompts"),
  // Privacy
  dataDir: process.env.DATA_DIR ? path.resolve(ROOT, process.env.DATA_DIR) : process.env.VERCEL ? path.join(os.tmpdir(), "call-analyzer-data") : path.join(ROOT, "data"),
  retentionDays: num(process.env.RETENTION_DAYS, 30),
  deleteAudioAfterAnalysis: bool(process.env.DELETE_AUDIO_AFTER_ANALYSIS, false),
  redactPii: bool(process.env.REDACT_PII, true),
  maxUploadMb: num(process.env.MAX_UPLOAD_MB, 25),
  maxDurationSec: num(process.env.MAX_AUDIO_SECONDS, 900),
  accessToken: process.env.ACCESS_TOKEN ?? "",
  samplesDir: path.join(ROOT, "samples")
};
function publicConfig() {
  return {
    transcriptionProvider: "gemini",
    transcriptionModel: config.transcriptionModel,
    speakerModel: config.speakerModel,
    analysisModel: config.analysisModel,
    fallbacks: { transcription: config.transcriptionFallbacks, speakers: config.speakerFallbacks, analysis: config.analysisFallbacks },
    confidenceThreshold: config.confidenceThreshold,
    retentionDays: config.retentionDays,
    deleteAudioAfterAnalysis: config.deleteAudioAfterAnalysis,
    redactPii: config.redactPii,
    maxUploadMb: config.maxUploadMb,
    apiKeyConfigured: Boolean(config.geminiKey),
    accessTokenRequired: Boolean(config.accessToken)
  };
}

// server/src/routes.ts
import fs9 from "node:fs/promises";
import path8 from "node:path";
import { waitUntil } from "@vercel/functions";
import express from "express";
import multer from "multer";

// server/src/lib/audio.ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs2 from "node:fs/promises";
import os2 from "node:os";
import path2 from "node:path";
var run = promisify(execFile);
var ffmpegOk = null;
async function hasFfmpeg() {
  if (ffmpegOk !== null) return ffmpegOk;
  try {
    await run("ffprobe", ["-version"]);
    await run("ffmpeg", ["-version"]);
    ffmpegOk = true;
  } catch {
    ffmpegOk = false;
  }
  return ffmpegOk;
}
async function probeDuration(file) {
  if (!await hasFfmpeg()) return null;
  try {
    const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
    const n = Number(stdout.trim());
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  } catch {
    return null;
  }
}
async function looksLikeAudio(file) {
  if (!await hasFfmpeg()) return null;
  try {
    const { stdout } = await run("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_type", "-of", "csv=p=0", file]);
    return stdout.includes("audio");
  } catch {
    return false;
  }
}
async function toSpeechMp3(file) {
  const out = path2.join(os2.tmpdir(), `ca-${Date.now()}-${Math.random().toString(36).slice(2)}.mp3`);
  await run("ffmpeg", ["-y", "-loglevel", "error", "-i", file, "-ac", "1", "-ar", "16000", "-b:a", "48k", out]);
  return { path: out, cleanup: () => fs2.rm(out, { force: true }) };
}
function formatFromName(name) {
  const ext = path2.extname(name).toLowerCase().replace(".", "");
  return ext === "m4a" ? "m4a" : ext === "webm" ? "webm" : ext === "wav" ? "wav" : "mp3";
}

// server/src/modules/review.ts
import { z } from "zod";

// server/src/store.ts
import crypto from "node:crypto";
import fs3 from "node:fs";
import fsp from "node:fs/promises";
import path3 from "node:path";
import { Readable } from "node:stream";
import { del, get, list as list2, put } from "@vercel/blob";
var useBlob = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
var callsDir = path3.join(config.dataDir, "calls");
var audioDir = path3.join(config.dataDir, "audio");
var tmpDir = path3.join(config.dataDir, "tmp");
var auditFile = path3.join(config.dataDir, "audit.log");
fs3.mkdirSync(tmpDir, { recursive: true });
if (!useBlob) {
  for (const d of [callsDir, audioDir]) fs3.mkdirSync(d, { recursive: true });
}
var paths = { callsDir, audioDir, tmpDir };
var cache = /* @__PURE__ */ new Map();
if (!useBlob) {
  for (const f of fs3.readdirSync(callsDir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const rec = JSON.parse(fs3.readFileSync(path3.join(callsDir, f), "utf8"));
      if (rec.status === "processing") {
        rec.status = "error";
        rec.error = { stage: rec.stage, message: "The server restarted during analysis. Please run it again." };
      }
      cache.set(rec.id, rec);
    } catch {
    }
  }
}
var newId = () => crypto.randomUUID().slice(0, 13).replace("-", "");
async function listCalls() {
  if (!useBlob) {
    return [...cache.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  const records = [];
  let cursor;
  do {
    const page = await list2({ prefix: "calls/", cursor });
    const batch = await Promise.all(
      page.blobs.filter((b) => b.pathname.endsWith(".json")).map(async (b) => {
        try {
          const res = await get(b.pathname, { access: "private", useCache: false });
          if (!res || res.statusCode !== 200 || !res.stream) return null;
          return JSON.parse(await new Response(res.stream).text());
        } catch {
          return null;
        }
      })
    );
    for (const r of batch) {
      if (r) records.push(r);
    }
    cursor = page.hasMore ? page.cursor : void 0;
  } while (cursor);
  return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
async function getCall(id) {
  if (!useBlob) {
    return cache.get(id) ?? null;
  }
  try {
    const res = await get(`calls/${id}.json`, { access: "private", useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return JSON.parse(await new Response(res.stream).text());
  } catch {
    return null;
  }
}
async function saveCall(rec) {
  rec.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  if (useBlob) {
    await put(`calls/${rec.id}.json`, JSON.stringify(rec, null, 2), {
      access: "private",
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: "application/json"
    });
    return rec;
  }
  cache.set(rec.id, rec);
  const file = path3.join(callsDir, `${rec.id}.json`);
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(rec, null, 2));
  await fsp.rename(tmp, file);
  return rec;
}
async function saveAudioFromPath(audioFile, srcPath, mimeType) {
  if (useBlob) {
    const buf = await fsp.readFile(srcPath);
    await put(`audio/${audioFile}`, buf, {
      access: "private",
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: mimeType || "audio/mpeg"
    });
    return;
  }
  await fsp.copyFile(srcPath, path3.join(audioDir, audioFile));
}
async function readAudio(rec) {
  if (!rec.audioFile || rec.audioDeleted) return null;
  if (!useBlob) {
    const p = path3.join(audioDir, rec.audioFile);
    if (!fs3.existsSync(p)) return null;
    return { path: p, contentType: rec.mimeType || "audio/mpeg" };
  }
  try {
    const res = await get(`audio/${rec.audioFile}`, { access: "private" });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return { stream: Readable.fromWeb(res.stream), contentType: res.blob.contentType || rec.mimeType || "audio/mpeg" };
  } catch {
    return null;
  }
}
async function withLocalAudioFile(rec, fn) {
  if (!rec.audioFile || rec.audioDeleted) {
    throw new Error("The audio file is no longer available (it may have been deleted for privacy).");
  }
  if (!useBlob) {
    return fn(path3.join(audioDir, rec.audioFile));
  }
  const res = await get(`audio/${rec.audioFile}`, { access: "private" });
  if (!res || res.statusCode !== 200 || !res.stream) {
    throw new Error("The audio file is no longer available (it may have been deleted for privacy).");
  }
  const tmpFile = path3.join(tmpDir, `${Date.now()}-${path3.basename(rec.audioFile)}`);
  await fsp.writeFile(tmpFile, Buffer.from(await new Response(res.stream).arrayBuffer()));
  try {
    return await fn(tmpFile);
  } finally {
    await fsp.rm(tmpFile, { force: true }).catch(() => {
    });
  }
}
async function deleteAudio(rec) {
  if (rec.audioFile) {
    if (useBlob) {
      await del(`audio/${rec.audioFile}`).catch(() => {
      });
    } else {
      await fsp.rm(path3.join(audioDir, rec.audioFile), { force: true });
    }
  }
  rec.audioDeleted = true;
  rec.audioFile = null;
}
async function deleteCall(id, reason) {
  const rec = await getCall(id);
  if (!rec) return false;
  await deleteAudio(rec);
  if (useBlob) {
    await del(`calls/${id}.json`).catch(() => {
    });
  } else {
    await fsp.rm(path3.join(callsDir, `${id}.json`), { force: true });
    cache.delete(id);
  }
  await audit({ action: "delete", callId: id, reason });
  return true;
}
async function audit(entry) {
  const line = JSON.stringify({ at: (/* @__PURE__ */ new Date()).toISOString(), ...entry });
  if (useBlob) {
    console.log(JSON.stringify({ audit: true, ...entry }));
    return;
  }
  await fsp.appendFile(auditFile, line + "\n");
}

// server/src/modules/analysis/validate.ts
import fs4 from "node:fs";

// server/src/lib/text.ts
function hms(sec) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s % 3600 / 60);
  const r = s % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}
function parseTimestamp(ts) {
  if (!ts) return null;
  const parts = ts.trim().split(":").map(Number);
  if (parts.some((p) => Number.isNaN(p))) return null;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}
var STOP = /* @__PURE__ */ new Set(["the", "a", "an", "is", "to", "i", "you", "and", "of", "it", "in", "on", "for", "no", "yes", "sir", "madam"]);
function tokens(s) {
  return s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((t) => t.length > 1 && !STOP.has(t));
}
function overlapRatio(quote, source) {
  const q = tokens(quote);
  if (q.length === 0) return 0;
  const src = new Set(tokens(source));
  return q.filter((t) => src.has(t)).length / q.length;
}
function redactPii(text) {
  return text.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]").replace(/\b[\w.-]{2,}@(?:ok\w+|ybl|paytm|upi|ibl|axl|apl|icici|sbi|hdfcbank)\b/gi, "[upi-id]").replace(/(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, "[phone]").replace(/\b(otp|pin|code)\b(\s*(?:is|:)?\s*)\d{4,6}\b/gi, "$1$2[code]");
}

// server/src/modules/analysis/validate.ts
var PARTY_TO_DECISION = {
  DRIVER: "DRIVER_RESPONSIBLE",
  CUSTOMER: "CUSTOMER_RESPONSIBLE",
  NEITHER: "NEITHER_RESPONSIBLE",
  UNKNOWN: "HUMAN_REVIEW_REQUIRED"
};
function penaltiesFor(decision) {
  return { customer: decision === "CUSTOMER_RESPONSIBLE", driver: decision === "DRIVER_RESPONSIBLE" };
}
function checkOne(ev, segments) {
  const t = parseTimestamp(ev.timestamp);
  if (t === null) return { verified: false, matchedSegmentId: null, reason: "Timestamp could not be read." };
  const near = segments.filter((s) => t >= s.start - 2.5 && t <= s.end + 2.5);
  const pool = near.length ? near : segments;
  let best = null;
  for (const seg of pool) {
    const next = segments.find((x) => x.id === seg.id + 1 && x.speakerLabel === seg.speakerLabel);
    const score = Math.max(overlapRatio(ev.original_statement, seg.text), next ? overlapRatio(ev.original_statement, `${seg.text} ${next.text}`) : 0);
    if (!best || score > best.score) best = { seg, score };
  }
  best = best;
  if (!best || best.score < 0.6) return { verified: false, matchedSegmentId: best?.seg.id ?? null, reason: "Quoted words were not found at this time in the transcript." };
  if (!near.includes(best.seg)) return { verified: false, matchedSegmentId: best.seg.id, reason: "Quote found, but at a different time." };
  if (best.seg.role !== "UNKNOWN" && ev.speaker !== "UNKNOWN" && best.seg.role !== ev.speaker) return { verified: false, matchedSegmentId: best.seg.id, reason: `Quote found, but it was said by the ${best.seg.role.toLowerCase()}.` };
  return { verified: true, matchedSegmentId: best.seg.id, reason: "Matches the transcript." };
}
function checkEvidence(a, segments) {
  return [
    ...a.responsibility.supporting_evidence.map((ev, index) => ({ list: "supporting", index, ...checkOne(ev, segments) })),
    ...a.responsibility.contradictory_evidence.map((ev, index) => ({ list: "contradictory", index, ...checkOne(ev, segments) }))
  ];
}
function checkSpeakers(a, t) {
  const ids = {
    S1: a.speaker_identification.speaker_1,
    S2: a.speaker_identification.speaker_2,
    S3: a.speaker_identification.speaker_3
  };
  return t.speakers.map((s) => {
    const m = ids[s.label];
    const analysisRole = m?.role ?? "UNKNOWN";
    return { label: s.label, transcriptRole: s.role, analysisRole, agrees: analysisRole === s.role };
  });
}
function enforceRules(a, t, booking, policy) {
  const notes = [];
  const r = structuredClone(a);
  const clamp = (n) => Math.max(0, Math.min(1, n > 1 && n <= 100 ? n / 100 : n));
  r.overall_confidence = clamp(r.overall_confidence);
  for (const k of ["speaker_1", "speaker_2", "speaker_3"]) {
    const sp = r.speaker_identification[k];
    if (sp) sp.confidence = clamp(sp.confidence);
  }
  const checks = checkEvidence(r, t.segments);
  const support = checks.filter((c) => c.list === "supporting");
  const verified = support.filter((c) => c.verified).length;
  if (checks.some((c) => !c.verified)) notes.push(`${checks.filter((c) => !c.verified).length} of ${checks.length} quoted statement(s) could not be matched to the transcript.`);
  const speakerChecks = checkSpeakers(r, t);
  const disagree = speakerChecks.filter((s) => !s.agrees && s.transcriptRole !== "UNKNOWN" && s.analysisRole !== "UNKNOWN");
  if (disagree.length) notes.push(`The analysis and the speaker step disagree about who is who (${disagree.map((d) => `${d.label}: ${d.transcriptRole.toLowerCase()} vs ${d.analysisRole.toLowerCase()}`).join(", ")}).`);
  const ca = r.cancellation_analysis;
  const reasons = [];
  if (r.responsibility.responsible_party !== "UNKNOWN" && r.responsibility.responsible_party !== ca.root_cause_party) {
    notes.push(`The recommended party (${r.responsibility.responsible_party}) did not match the root cause party (${ca.root_cause_party}).`);
    reasons.push("The AI answer was inconsistent about who caused the cancellation.");
  }
  const party = r.responsibility.responsible_party;
  if (party !== "UNKNOWN") {
    if (r.overall_confidence < config.confidenceThreshold) reasons.push(`AI confidence ${Math.round(r.overall_confidence * 100)}% is below the ${Math.round(config.confidenceThreshold * 100)}% threshold.`);
    if (verified === 0) reasons.push("None of the supporting evidence could be matched to the transcript.");
    const unknownRoles = t.speakers.some((s) => s.role === "UNKNOWN") || t.warnings.some((w) => w.startsWith("Only one voice"));
    if (unknownRoles) reasons.push("Customer and driver could not be reliably told apart.");
    if (disagree.length) reasons.push("Speaker roles are disputed.");
  }
  let forced = false;
  if (reasons.length) {
    forced = true;
    notes.push(`Changed responsible party ${party} to UNKNOWN: ${reasons.join(" ")}`);
    r.responsibility.responsible_party = "UNKNOWN";
    r.responsibility.missing_information = [...r.responsibility.missing_information, ...reasons];
  }
  const finalParty = r.responsibility.responsible_party;
  const allowed = finalParty === "DRIVER" || finalParty === "CUSTOMER" ? [finalParty, "NONE"] : finalParty === "NEITHER" ? ["NONE"] : ["UNKNOWN"];
  if (!allowed.includes(r.penalty_recommendation.recommended_party)) {
    if (!forced) notes.push(`Penalty party ${r.penalty_recommendation.recommended_party} did not fit the responsible party and was corrected.`);
    r.penalty_recommendation.recommended_party = allowed[0];
    if (finalParty === "UNKNOWN") r.penalty_recommendation.recommended_action = "No penalty. Send to a human reviewer.";
    if (finalParty === "NEITHER") r.penalty_recommendation.recommended_action = "No penalty for either party.";
  }
  if (finalParty === "UNKNOWN") r.penalty_recommendation.human_review_required = true;
  const eligibility = checkPenaltyEligibility(r, booking, policy);
  if (eligibility.invalidPolicyRules.length) notes.push(`Cited policy rule(s) not found in the policy: ${eligibility.invalidPolicyRules.join(", ")}.`);
  if (eligibility.status !== "ELIGIBLE" && (r.penalty_recommendation.recommended_party === "CUSTOMER" || r.penalty_recommendation.recommended_party === "DRIVER")) {
    notes.push(`Penalty for the ${r.penalty_recommendation.recommended_party.toLowerCase()} held: ${eligibility.verificationNeeded.join(" ")}`);
    r.penalty_recommendation.recommended_party = "NONE";
    r.penalty_recommendation.recommended_action = "No penalty for now, pending verification.";
    r.penalty_recommendation.policy_verification_required = true;
  }
  if (eligibility.status === "ELIGIBLE" && (finalParty === "CUSTOMER" || finalParty === "DRIVER") && r.penalty_recommendation.recommended_party !== finalParty) {
    notes.push(`Booking and policy checks passed, so the penalty recommendation was set to the ${finalParty.toLowerCase()} (still needs human confirmation).`);
    r.penalty_recommendation.recommended_party = finalParty;
    r.penalty_recommendation.recommended_action = `Penalty for the ${finalParty.toLowerCase()}, after human review confirms it.`;
  }
  r.penalty_eligibility.status = eligibility.status;
  r.penalty_eligibility.verification_needed = eligibility.verificationNeeded;
  const decision = PARTY_TO_DECISION[finalParty];
  const customerPenalty = r.penalty_recommendation.recommended_party === "CUSTOMER";
  const driverPenalty = r.penalty_recommendation.recommended_party === "DRIVER";
  return {
    existingRule: existingRuleOutcome(r, booking, customerPenalty, driverPenalty, decision, eligibility),
    penaltyEligibility: eligibility,
    result: r,
    decision,
    customerPenalty,
    driverPenalty,
    humanReviewRequired: decision === "HUMAN_REVIEW_REQUIRED",
    reviewReasons: decision === "HUMAN_REVIEW_REQUIRED" ? reasons.length ? reasons : r.responsibility.missing_information.length ? r.responsibility.missing_information : ["The call does not establish who caused the cancellation."] : [],
    checks,
    speakerChecks,
    notes,
    forced
  };
}
function existingRuleOutcome(r, booking, customerPenalty, driverPenalty, decision, elig) {
  let penalisedParty = "UNKNOWN";
  let source = "UNKNOWN";
  if (booking?.cancelledBy === "CUSTOMER" || booking?.cancelledBy === "DRIVER") {
    penalisedParty = booking.cancelledBy;
    source = "BOOKING_RECORD";
  } else {
    const by = r.cancellation_analysis.actual_cancellation_by;
    if ((by === "CUSTOMER" || by === "DRIVER") && r.cancellation_analysis.actual_cancellation_confirmed === "YES") {
      penalisedParty = by;
      source = "CALL";
    }
  }
  const newParty = customerPenalty ? "CUSTOMER" : driverPenalty ? "DRIVER" : elig.pendingParty ?? "NONE";
  const differsFromNew = penalisedParty !== "UNKNOWN" && penalisedParty !== newParty;
  const name = (p) => p.toLowerCase();
  let note;
  if (penalisedParty === "UNKNOWN") note = "It is not known who pressed Cancel, so the old rule cannot be applied.";
  else if (!differsFromNew && elig.status === "PENDING_VERIFICATION") note = `The old rule would also penalise the ${name(penalisedParty)}. The new system agrees the ${name(penalisedParty)} caused it, but holds the penalty until it is verified.`;
  else if (!differsFromNew) note = `The old rule would also penalise the ${name(penalisedParty)}. Here that matches who caused the cancellation.`;
  else if (decision === "HUMAN_REVIEW_REQUIRED") note = `The old rule would penalise the ${name(penalisedParty)} just for pressing Cancel. The new system holds any penalty until a person reviews the call.`;
  else if (newParty === "NONE") note = `The old rule would penalise the ${name(penalisedParty)} for pressing Cancel, but neither party caused this cancellation.`;
  else note = `The old rule would penalise the ${name(penalisedParty)} for pressing Cancel, but the ${name(newParty)} caused the cancellation. This penalty would be corrected${elig.status === "PENDING_VERIFICATION" ? " (any penalty for the " + name(newParty) + " is held until verified)" : ""}.`;
  return { penalisedParty, source, differsFromNew, note };
}
var policyCache;
function policyText(given) {
  if (given) return given;
  try {
    policyCache ??= fs4.readFileSync(config.policyFile, "utf8");
  } catch {
    policyCache = "";
  }
  return policyCache;
}
function checkPenaltyEligibility(r, booking, policy) {
  const party = r.responsibility.responsible_party;
  const ids = new Set([...policyText(policy).matchAll(/^\s*-\s*([A-Z]\d+)\./gm)].map((m) => m[1]));
  const cited = [...new Set(r.penalty_eligibility.policy_rules.map((x) => x.trim().toUpperCase().replace(/^RULE\s*/, "")))];
  const validPolicyRules = cited.filter((x) => ids.has(x));
  const invalidPolicyRules = cited.filter((x) => !ids.has(x));
  const hasBooking = !!booking && (booking.displayedFare != null || !!booking.bookingId || !!booking.rideAccepted || !!booking.cancelledBy);
  const accepted = booking?.rideAccepted === "YES";
  const cancelLogged = !!booking?.cancelledBy && booking.cancelledBy !== "UNKNOWN";
  const bookingVerified = hasBooking && accepted && cancelLogged;
  if (party !== "CUSTOMER" && party !== "DRIVER") {
    return { status: "NOT_APPLICABLE", pendingParty: null, bookingVerified, validPolicyRules, invalidPolicyRules, verificationNeeded: [] };
  }
  const need = [];
  if (!hasBooking) need.push("No booking record: check that the ride was accepted and who actually cancelled.");
  else {
    if (!accepted) need.push("Booking record does not show the ride was accepted.");
    if (!cancelLogged) need.push("Booking record does not show who actually cancelled.");
  }
  const isHumanReview = (v) => /human review|reviewer|\bP1\b/i.test(v);
  const isBooking = (v) => /booking|cancel(l)?ation log|who (actually )?cancel|ride was accepted/i.test(v);
  const modelItems = r.penalty_eligibility.verification_needed.filter((v) => !isHumanReview(v) && !isBooking(v));
  const modelPolicyItems = modelItems.filter((v) => /polic|rule/i.test(v));
  if (!validPolicyRules.length && !modelPolicyItems.length) need.push(`No policy rule found that covers what the ${party.toLowerCase()} did.`);
  for (const v of modelItems) if (!need.includes(v)) need.push(v);
  const status = need.length === 0 ? "ELIGIBLE" : "PENDING_VERIFICATION";
  return { status, pendingParty: status === "PENDING_VERIFICATION" ? party : null, bookingVerified, validPolicyRules, invalidPolicyRules, verificationNeeded: status === "ELIGIBLE" ? [] : need };
}

// server/src/modules/review.ts
var ReviewInput = z.object({
  decision: z.enum(["DRIVER_RESPONSIBLE", "CUSTOMER_RESPONSIBLE", "NEITHER_RESPONSIBLE"]),
  reason: z.string().trim().max(2e3).default(""),
  reviewer: z.string().trim().min(2, "Please enter the reviewer name.").max(120),
  /** Reviewer confirms they checked the booking record and policy. Needed when the penalty was pending verification. */
  penaltyVerified: z.boolean().default(false)
});
async function recordReview(rec, input) {
  const ai = rec.analysis?.decision;
  const agrees = ai === input.decision;
  if (!agrees && input.reason.length < 10) throw new Error("Please explain why you are changing the AI recommendation (at least 10 characters).");
  const p = penaltiesFor(input.decision);
  const pe = rec.analysis?.penaltyEligibility;
  const aiEligibleSame = pe?.status === "ELIGIBLE" && agrees;
  const penaltyAllowed = !pe || aiEligibleSame || input.penaltyVerified;
  const penaltyHeld = !penaltyAllowed && (p.customer || p.driver);
  const review = {
    finalDecision: input.decision,
    customerPenalty: penaltyAllowed && p.customer,
    driverPenalty: penaltyAllowed && p.driver,
    penaltyHeld,
    penaltyVerified: input.penaltyVerified,
    agreesWithAi: agrees,
    reason: input.reason,
    reviewer: input.reviewer,
    at: (/* @__PURE__ */ new Date()).toISOString()
  };
  rec.review = review;
  rec.reviewHistory = [...rec.reviewHistory ?? [], review];
  await saveCall(rec);
  await audit({ action: agrees ? "review_confirmed" : "review_overridden", callId: rec.id, aiDecision: ai, finalDecision: input.decision, penaltyHeld, penaltyVerified: input.penaltyVerified, reviewer: input.reviewer });
  return review;
}

// server/src/pipeline.ts
import fs8 from "node:fs/promises";
import path7 from "node:path";

// server/src/lib/gemini.ts
import { AsyncLocalStorage } from "node:async_hooks";
var usageStore = new AsyncLocalStorage();
async function withUsage(fn) {
  const usage = [];
  const value = await usageStore.run(usage, fn);
  return { value, usage };
}
var LlmError = class extends Error {
  constructor(kind, message, status) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
  kind;
  status;
};
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function geminiHeaders() {
  const key = config.geminiKey.trim();
  if (!key) throw new LlmError("config", "GEMINI_API_KEY is not set on the server. Add it to .env and restart.");
  return { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}
function readError(json) {
  const e = Array.isArray(json) ? json[0]?.error : json?.error;
  if (!e) return void 0;
  return { message: String(e.message ?? "Unknown error"), status: e.status, code: typeof e.code === "number" ? e.code : void 0 };
}
function accountProblem(httpStatus, msg) {
  if (/valid api key|api key not valid|api_key_invalid|invalid api key|api key expired/i.test(msg) || httpStatus === 401)
    return `Google rejected GEMINI_API_KEY (${httpStatus}: ${msg}). The key is wrong, deleted or expired. Put a valid key from Google AI Studio in .env and restart.`;
  if (httpStatus === 403)
    return `Google refused this request (403: ${msg}). The Gemini API may not be enabled for this key's project, or the key is restricted.`;
  return void 0;
}
async function checkGeminiKey() {
  if (!config.geminiKey.trim()) return { ok: false, message: "GEMINI_API_KEY is not set. Analysis will not run." };
  try {
    const res = await fetch(`${config.geminiBaseUrl}/models`, { headers: geminiHeaders(), signal: AbortSignal.timeout(1e4) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = readError(json);
      return { ok: false, message: accountProblem(res.status, e?.message ?? "") ?? `Gemini key check failed (HTTP ${res.status}: ${e?.message ?? "no details"}).` };
    }
    const available = new Set((json?.data ?? []).map((m) => String(m.id ?? "").replace(/^models\//, "")));
    const wanted = [config.transcriptionModel, config.speakerModel, config.analysisModel];
    const missing = available.size ? wanted.filter((m) => !available.has(m)) : [];
    if (missing.length) return { ok: true, message: `Gemini key is valid, but these models are not available to it: ${missing.join(", ")}. Their backup models will be used.`, missingModels: missing };
    return { ok: true, message: "Gemini key is valid." };
  } catch (e) {
    return { ok: false, message: `Could not reach the Gemini API to check the key: ${e.message}` };
  }
}
async function once(model, opts, useSchema) {
  const headers = geminiHeaders();
  let messages = opts.messages;
  if (opts.schema && !useSchema) {
    const note = `

The JSON must follow this JSON Schema exactly:
${JSON.stringify(opts.schema.schema)}`;
    messages = messages.map((m, i) => i === 0 && m.role === "system" && typeof m.content === "string" ? { ...m, content: m.content + note } : m);
  }
  const body = { model, messages, max_tokens: opts.maxTokens ?? 4e3 };
  if (opts.schema) {
    body.response_format = useSchema ? { type: "json_schema", json_schema: { name: opts.schema.name, strict: true, schema: cleanSchema(opts.schema.schema) } } : { type: "json_object" };
  }
  if (opts.reasoningEffort) body.reasoning_effort = opts.reasoningEffort;
  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? config.llmTimeoutMs;
  let res;
  try {
    res = await fetch(`${config.geminiBaseUrl}/chat/completions`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const name = e.name;
    if (name === "TimeoutError" || name === "AbortError") throw new LlmError("timeout", `Gemini (${model}) did not answer within ${Math.round(timeoutMs / 1e3)} s.`);
    throw new LlmError("network", `Could not reach the Gemini API: ${e.message}`);
  }
  const raw = await res.text();
  let json;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new LlmError(res.ok ? "malformed" : "http", `Gemini returned a non-JSON response (HTTP ${res.status}).`, res.status);
  }
  const apiErr = readError(json);
  if (!res.ok || apiErr) {
    const msg = apiErr?.message ?? `HTTP ${res.status}`;
    const code = res.ok ? apiErr?.code ?? 500 : res.status;
    const account = accountProblem(code, msg);
    if (account) throw new LlmError("auth", account, code);
    if (code === 429) {
      const err = new LlmError("rate_limit", `Gemini quota or rate limit reached for ${model} (429: ${msg}).`, 429);
      const retryAfter = Number(res.headers.get("retry-after"));
      err.retryAfterMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1e3 : void 0;
      throw err;
    }
    if (code === 404) throw new LlmError("model", `Gemini model "${model}" was not found or is not available to this key (404: ${msg}).`, 404);
    throw new LlmError("http", `Gemini error for ${model} (${code}): ${msg}`, code);
  }
  const choice = json.choices?.[0];
  let text = choice?.message?.content ?? "";
  if (Array.isArray(text)) text = text.map((p) => p.text ?? "").join("");
  if (choice?.finish_reason === "content_filter" || choice?.message?.refusal) throw new LlmError("refused", "The Gemini model refused to answer this request (safety filter).");
  if (!text) throw new LlmError("malformed", `Gemini (${model}) returned an empty answer.`);
  if (choice?.finish_reason === "length" && opts.schema) throw new LlmError("malformed", "The AI answer was cut off because it was too long.");
  const u = json.usage ?? {};
  usageStore.getStore()?.push({ model, inputTokens: u.prompt_tokens ?? 0, outputTokens: u.completion_tokens ?? 0, costUsd: 0, ms: Date.now() - started });
  return { text, model, usage: json.usage };
}
function cleanSchema(schema) {
  const { $schema: _drop, ...rest } = schema;
  return rest;
}
var schemaUnsupported = /* @__PURE__ */ new Set();
async function withRetries(model, opts) {
  const mode = (process.env.STRUCTURED_OUTPUT ?? "auto").toLowerCase();
  let useSchema = Boolean(opts.schema) && mode !== "json_object" && !schemaUnsupported.has(model);
  let lastErr;
  for (let attempt = 0; attempt <= config.llmMaxRetries; attempt++) {
    try {
      return await once(model, opts, useSchema);
    } catch (e) {
      lastErr = e;
      if (!(e instanceof LlmError)) throw e;
      if (useSchema && e.kind === "http" && e.status === 400 && /schema|response_format|json/i.test(e.message)) {
        useSchema = false;
        schemaUnsupported.add(model);
        attempt--;
        continue;
      }
      const retryable = e.kind === "rate_limit" || e.kind === "timeout" || e.kind === "network" || e.kind === "http" && (e.status ?? 0) >= 500;
      if (!retryable || attempt === config.llmMaxRetries) throw e;
      const wait = e.retryAfterMs ?? 1e3 * 2 ** attempt + Math.random() * 300;
      await sleep(Math.min(wait, 2e4));
    }
  }
  throw lastErr;
}
async function chat(opts) {
  const models = [opts.model, ...opts.fallbacks ?? []].filter((m, i, a) => m && a.indexOf(m) === i);
  let lastErr;
  for (const model of models) {
    try {
      return await withRetries(model, opts);
    } catch (e) {
      lastErr = e;
      const tryNext = e instanceof LlmError && (e.kind === "model" || e.kind === "rate_limit" || e.kind === "timeout" || e.kind === "http" && (e.status ?? 0) >= 500);
      if (!tryNext) throw e;
      if (process.env.DEBUG_ANALYSIS) console.error(`[gemini] ${model} failed (${e.message}); trying the next model`);
    }
  }
  throw lastErr;
}
function extractJson(text) {
  const cleaned = text.replace(/^\s*```(?:json)?/i, "").replace(/```\s*$/i, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const a = cleaned.indexOf("{");
    const b = cleaned.lastIndexOf("}");
    if (a >= 0 && b > a) {
      try {
        return JSON.parse(cleaned.slice(a, b + 1));
      } catch {
      }
    }
    throw new LlmError("malformed", "The AI answer was not valid JSON.");
  }
}

// server/src/modules/analysis/analyze.ts
import fs5 from "node:fs/promises";
import path4 from "node:path";
import { z as z3 } from "zod";

// server/src/modules/analysis/schema.ts
import { z as z2 } from "zod";
var Party4 = z2.enum(["DRIVER", "CUSTOMER", "NEITHER", "UNKNOWN"]);
var Role = z2.enum(["CUSTOMER", "DRIVER", "UNKNOWN"]);
var ROOT_CAUSES = [
  "DRIVER_REQUESTED_EXTRA_FARE",
  "DRIVER_REFUSED_TO_PROCEED",
  "DRIVER_DID_NOT_ARRIVE",
  "DRIVER_REQUESTED_CUSTOMER_TO_CANCEL",
  "CUSTOMER_CHANGED_MIND",
  "CUSTOMER_REQUESTED_CANCELLATION",
  "CUSTOMER_NOT_AVAILABLE",
  "INCORRECT_PICKUP_LOCATION",
  "INCORRECT_DESTINATION",
  "FARE_DISAGREEMENT",
  "PAYMENT_DISAGREEMENT",
  "LONG_WAITING_TIME",
  "CUSTOMER_REQUESTED_ADDITIONAL_WAITING_TIME",
  "VEHICLE_OR_DRIVER_ISSUE",
  "SAFETY_CONCERN",
  "MUTUAL_AGREEMENT",
  "EXTERNAL_CIRCUMSTANCE",
  "OTHER",
  "UNKNOWN"
];
var SpeakerId = z2.strictObject({ role: Role, confidence: z2.number(), evidence: z2.string() });
var EvidenceItem = z2.strictObject({
  speaker: Role,
  timestamp: z2.string(),
  original_statement: z2.string(),
  interpretation: z2.string(),
  relevance: z2.string()
});
var AnalysisSchema = z2.strictObject({
  speaker_identification: z2.strictObject({
    speaker_1: SpeakerId,
    speaker_2: SpeakerId,
    speaker_3: SpeakerId.nullable()
  }),
  conversation_summary: z2.string(),
  booking_context: z2.strictObject({
    ride_acceptance_established: z2.enum(["YES", "NO", "UNKNOWN"]),
    displayed_fare: z2.number().nullable(),
    displayed_fare_source: z2.enum(["BOOKING_RECORD", "VERBAL_STATEMENT", "UNKNOWN"]),
    extra_fare_requested: z2.number().nullable(),
    extra_fare_requested_by: z2.enum(["DRIVER", "CUSTOMER", "NONE", "UNKNOWN"])
  }),
  cancellation_analysis: z2.strictObject({
    cancellation_initiated_by: z2.enum(["CUSTOMER", "DRIVER", "MUTUAL", "UNKNOWN"]),
    root_cause_party: Party4,
    cancellation_suggestion_by: Party4,
    actual_cancellation_by: z2.enum(["DRIVER", "CUSTOMER", "PLATFORM", "UNKNOWN"]),
    actual_cancellation_confirmed: z2.enum(["YES", "NO", "UNKNOWN"]),
    root_cause_category: z2.enum(ROOT_CAUSES),
    root_cause_explanation: z2.string()
  }),
  responsibility: z2.strictObject({
    responsible_party: Party4,
    reasoning: z2.string(),
    supporting_evidence: z2.array(EvidenceItem),
    contradictory_evidence: z2.array(EvidenceItem),
    missing_information: z2.array(z2.string()),
    unverified_claims: z2.array(z2.string())
  }),
  penalty_eligibility: z2.strictObject({
    status: z2.enum(["ELIGIBLE", "PENDING_VERIFICATION", "NOT_APPLICABLE"]),
    policy_rules: z2.array(z2.string()),
    verification_needed: z2.array(z2.string()),
    explanation: z2.string()
  }),
  penalty_recommendation: z2.strictObject({
    recommended_action: z2.string(),
    recommended_party: z2.enum(["DRIVER", "CUSTOMER", "NONE", "UNKNOWN"]),
    policy_verification_required: z2.boolean(),
    human_review_required: z2.boolean(),
    explanation: z2.string()
  }),
  overall_confidence: z2.number()
});

// server/src/modules/analysis/analyze.ts
function formatTranscript(t, redact) {
  return t.segments.map((s) => {
    const sp = t.speakers.find((x) => x.label === s.speakerLabel);
    const who = `${s.speakerLabel} [suggested: ${s.role}${sp ? `, ${Math.round(sp.confidence * 100)}%` : ""}]`;
    const flags = [s.overlap ? "overlapping speech" : "", s.unclear ? "unclear audio" : ""].filter(Boolean).join(", ");
    return `[${hms(s.start)}] ${who}: ${redact ? redactPii(s.text) : s.text}${flags ? `  {${flags}}` : ""}`;
  }).join("\n");
}
function formatBooking(b) {
  if (!b || b.displayedFare == null && !b.cancelledBy && !b.rideAccepted && !b.bookingId) return "No booking record available.";
  return [
    b.bookingId ? `Booking ID: ${b.bookingId}` : "",
    b.displayedFare != null ? `Fare displayed in the app at booking: \u20B9${b.displayedFare}` : "Displayed fare: not in the record",
    `Driver accepted the ride: ${b.rideAccepted ?? "unknown"}`,
    `Cancelled in the system by: ${b.cancelledBy ?? "unknown"}`,
    "Source: booking system (reliable record)."
  ].filter(Boolean).join("\n");
}
async function requestAnalysis(t, booking) {
  const speakerWarnings = t.warnings;
  const [prompt, business, update, rules, policy] = await Promise.all([
    fs5.readFile(path4.join(config.promptsDir, "analysis-system-prompt.md"), "utf8"),
    fs5.readFile(path4.join(config.promptsDir, "business-context.md"), "utf8"),
    fs5.readFile(path4.join(config.promptsDir, "responsibility-vs-penalty.md"), "utf8"),
    fs5.readFile(path4.join(config.promptsDir, "analysis-output-rules.md"), "utf8"),
    fs5.readFile(config.policyFile, "utf8")
  ]);
  const system = `${business.trim()}

---

${prompt.trim()}

---

${update.trim()}

---

${rules.trim()}`;
  const duration = t.segments.length ? t.segments[t.segments.length - 1].end : 0;
  const user = [
    "## Cancellation policy",
    policy.trim(),
    "",
    "## Booking record",
    formatBooking(booking),
    "",
    "## Call details",
    `Language: ${t.language}`,
    `Length: about ${Math.round(duration)} seconds`,
    `Audio quality: ${t.quality.overall}${t.quality.notes.length ? ` (${t.quality.notes.join("; ")})` : ""}`,
    `Call cut off before the end: ${t.quality.cutOff ? "yes" : "no"}`,
    speakerWarnings.length ? `Speaker identification warnings: ${speakerWarnings.join(" ")}` : "Speaker identification warnings: none",
    config.redactPii ? "Personal details such as phone numbers have been replaced with [phone], [email] and similar tags." : "",
    "",
    `Voices found: ${t.speakers.map((s) => `${s.label} (suggested role ${s.role}, ${Math.round(s.confidence * 100)}%)`).join(", ") || "not separated"}`,
    "",
    "## Transcript (timestamps are HH:MM:SS from the start of the call)",
    formatTranscript(t, config.redactPii),
    "",
    "Analyse the call and return the JSON object."
  ].filter((x) => x !== "").join("\n");
  const messages = [
    { role: "system", content: system },
    { role: "user", content: user }
  ];
  const schema = { name: "cancellation_analysis", schema: z3.toJSONSchema(AnalysisSchema) };
  const call = (msgs) => chat({ model: config.analysisModel, fallbacks: config.analysisFallbacks, messages: msgs, schema, maxTokens: 8e3 });
  let res = await call(messages).catch(async (e) => {
    if (e instanceof LlmError && /cut off/.test(e.message)) return call([...messages, { role: "user", content: "Your last answer was too long and was cut off. Answer again with shorter text in every field." }]);
    throw e;
  });
  let parsed = AnalysisSchema.safeParse(safeJson(res.text));
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    if (process.env.DEBUG_ANALYSIS) console.error("[analysis] first answer failed validation:", issues);
    res = await chat({
      model: config.analysisModel,
      fallbacks: config.analysisFallbacks,
      schema,
      maxTokens: 8e3,
      messages: [...messages, { role: "assistant", content: res.text.slice(0, 6e3) }, { role: "user", content: `That answer did not match the required JSON format (${issues}). Return the corrected JSON object only.` }]
    });
    parsed = AnalysisSchema.safeParse(safeJson(res.text));
    if (!parsed.success) throw new LlmError("malformed", `The analysis model returned JSON in the wrong format twice: ${parsed.error.issues[0]?.message}`);
  }
  return { parsed: parsed.data, model: res.model, provider: "gemini", policy };
}
function finaliseDecision(answer, t, booking) {
  const v = enforceRules(answer.parsed, t, booking, answer.policy);
  const { result, checks, notes, forced } = v;
  return {
    result,
    aiOriginal: answer.parsed,
    decision: v.decision,
    customerPenalty: v.customerPenalty,
    driverPenalty: v.driverPenalty,
    humanReviewRequired: v.humanReviewRequired,
    reviewReasons: v.reviewReasons,
    speakerChecks: v.speakerChecks,
    existingRule: v.existingRule,
    penaltyEligibility: v.penaltyEligibility,
    evidenceChecks: checks,
    validationNotes: notes,
    forcedReview: forced,
    model: answer.model,
    provider: answer.provider,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    piiRedacted: config.redactPii
  };
}
var TOP_KEYS = Object.keys(AnalysisSchema.shape);
function hoistSections(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
  const o = obj;
  for (const key of TOP_KEYS) {
    if (o[key] !== void 0) continue;
    for (const parent of TOP_KEYS) {
      const child = o[parent];
      if (child && typeof child === "object" && !Array.isArray(child) && child[key] !== void 0) {
        o[key] = child[key];
        delete child[key];
        break;
      }
    }
  }
  return o;
}
function safeJson(text) {
  try {
    return hoistSections(extractJson(text));
  } catch {
    return null;
  }
}

// server/src/modules/speakers.ts
import fs6 from "node:fs/promises";
import path5 from "node:path";
import { z as z4 } from "zod";
var RolesSchema = z4.strictObject({
  speakers: z4.array(
    z4.strictObject({
      label: z4.string(),
      role: z4.enum(["CUSTOMER", "DRIVER", "UNKNOWN"]),
      confidence: z4.number(),
      cues: z4.array(z4.string())
    })
  ),
  segment_roles: z4.array(z4.strictObject({ id: z4.number(), role: z4.enum(["CUSTOMER", "DRIVER", "UNKNOWN"]) }))
});
var MIN_ROLE_CONFIDENCE = 0.6;
async function identifySpeakers(segments) {
  const warnings = [];
  const labels = [...new Set(segments.map((s) => s.speakerLabel))];
  const diarized = !labels.includes("S?");
  if (diarized && labels.length < 2) warnings.push("Only one voice was found in the recording. The other party may be missing.");
  if (diarized && labels.length > 2) warnings.push(`${labels.length} different voices were found. Check that the right people are labelled.`);
  const prompt = await fs6.readFile(path5.join(config.promptsDir, "speaker-roles-prompt.md"), "utf8");
  const lines = segments.map((s) => `#${s.id} [${hms(s.start)}] ${s.speakerLabel}: ${s.text}`).join("\n");
  const res = await chat({
    model: config.speakerModel,
    fallbacks: config.speakerFallbacks,
    schema: { name: "speaker_roles", schema: z4.toJSONSchema(RolesSchema) },
    maxTokens: 2e3,
    messages: [
      { role: "system", content: prompt },
      {
        role: "user",
        content: `${diarized ? "Speakers are separated by voice." : 'The transcription service could NOT separate voices (all lines are "S?"). Fill segment_roles with a role for EVERY line id, and return an empty speakers list.'}
If speakers are separated, leave segment_roles empty.

Transcript:
${lines}`
      }
    ]
  });
  const parsed = RolesSchema.parse(extractJson(res.text));
  const info = labels.filter((l) => l !== "S?").map((label) => {
    const found = parsed.speakers.find((s) => s.label === label);
    const confidence = Math.max(0, Math.min(1, found?.confidence ?? 0));
    const role = found && confidence >= MIN_ROLE_CONFIDENCE ? found.role : "UNKNOWN";
    return { label, role, confidence, cues: found?.cues ?? [] };
  });
  const roleCount = (r) => info.filter((s) => s.role === r).length;
  if (labels.length === 2 && (roleCount("CUSTOMER") > 1 || roleCount("DRIVER") > 1)) {
    warnings.push("Both voices were given the same role, so roles were set to Unknown.");
    info.forEach((s) => s.role = "UNKNOWN");
  }
  if (info.some((s) => s.role === "UNKNOWN")) warnings.push("At least one speaker could not be identified as customer or driver.");
  const byLabel = new Map(info.map((s) => [s.label, s.role]));
  const perSeg = new Map(parsed.segment_roles.map((r) => [r.id, r.role]));
  return {
    segments: segments.map((s) => ({ ...s, role: s.speakerLabel === "S?" ? perSeg.get(s.id) ?? "UNKNOWN" : byLabel.get(s.speakerLabel) ?? "UNKNOWN" })),
    speakers: info,
    warnings
  };
}

// server/src/modules/transcription/geminiAudio.ts
import fs7 from "node:fs/promises";
import path6 from "node:path";
import { z as z6 } from "zod";

// server/src/modules/transcription/types.ts
import { z as z5 } from "zod";
var RawTranscriptSchema = z5.strictObject({
  language: z5.string(),
  segments: z5.array(
    z5.strictObject({
      start: z5.number(),
      end: z5.number(),
      speaker: z5.string(),
      text: z5.string(),
      overlap: z5.boolean(),
      unclear: z5.boolean()
    })
  ),
  quality: z5.strictObject({
    overall: z5.enum(["good", "fair", "poor"]),
    notes: z5.array(z5.string())
  }),
  call_cut_off: z5.boolean()
});

// server/src/modules/transcription/geminiAudio.ts
function geminiAudioProvider() {
  return {
    name: "gemini",
    model: config.transcriptionModel,
    diarizes: true,
    async transcribe(input) {
      const prompt = await fs7.readFile(path6.join(config.promptsDir, "transcription-prompt.md"), "utf8");
      const audio = await fs7.readFile(input.path);
      const res = await chat({
        model: config.transcriptionModel,
        fallbacks: config.transcriptionFallbacks,
        timeoutMs: config.transcriptionTimeoutMs,
        maxTokens: 16e3,
        reasoningEffort: "low",
        schema: { name: "transcript", schema: z6.toJSONSchema(RawTranscriptSchema) },
        messages: [
          { role: "system", content: prompt },
          {
            role: "user",
            content: [
              { type: "text", text: `Transcribe this phone call${input.durationSec ? ` (about ${Math.round(input.durationSec)} seconds long)` : ""}. Return the JSON only.` },
              { type: "input_audio", input_audio: { data: audio.toString("base64"), format: input.format } }
            ]
          }
        ]
      });
      const parsed = RawTranscriptSchema.safeParse(extractJson(res.text));
      if (!parsed.success) throw new LlmError("malformed", `Transcription result did not match the expected format: ${parsed.error.issues[0]?.message}`);
      return parsed.data;
    }
  };
}

// server/src/modules/transcription/index.ts
function getTranscriber() {
  return geminiAudioProvider();
}

// server/src/pipeline.ts
var running = /* @__PURE__ */ new Set();
async function tracked(rec, stage, fn) {
  const t0 = Date.now();
  const { value, usage } = await withUsage(fn);
  const entry = {
    stage,
    models: [...new Set(usage.map((u) => u.model))],
    calls: usage.length,
    inputTokens: usage.reduce((a, u) => a + u.inputTokens, 0),
    outputTokens: usage.reduce((a, u) => a + u.outputTokens, 0),
    costUsd: usage.reduce((a, u) => a + u.costUsd, 0),
    ms: Date.now() - t0
  };
  rec.usage = [...(rec.usage ?? []).filter((u) => u.stage !== stage), entry];
  return value;
}
async function enter(rec, stage, note) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const prev = rec.stages[rec.stages.length - 1];
  if (prev && !prev.endedAt) {
    prev.endedAt = now;
    prev.ok = true;
  }
  rec.stage = stage;
  if (stage !== "done") rec.stages.push({ stage, startedAt: now, note });
  await saveCall(rec);
}
async function loadSampleTranscript(rec) {
  const sample = JSON.parse(await fs8.readFile(path7.join(config.samplesDir, `${rec.sampleId}.json`), "utf8"));
  const order = [];
  const segments = sample.transcript.segments.map((s, i) => {
    if (!order.includes(s.role)) order.push(s.role);
    return { id: i + 1, start: s.start, end: s.end, speakerLabel: `S${order.indexOf(s.role) + 1}`, role: "UNKNOWN", text: s.text };
  });
  return {
    language: sample.transcript.language,
    segments,
    quality: { overall: sample.transcript.quality.overall, notes: sample.transcript.quality.notes, cutOff: sample.transcript.quality.notes.some((n) => /cut|drop/i.test(n)) },
    provider: "sample",
    model: "written script (sample)",
    isSampleTranscript: true
  };
}
async function transcribe(rec) {
  return withLocalAudioFile(rec, async (file) => {
    const provider = getTranscriber();
    let input = { path: file, format: formatFromName(rec.fileName), durationSec: rec.durationSec };
    let cleanup = null;
    if (await hasFfmpeg()) {
      const conv = await toSpeechMp3(file);
      input = { ...input, path: conv.path, format: "mp3" };
      cleanup = conv.cleanup;
    }
    try {
      const raw = await provider.transcribe(input);
      const segments = raw.segments.filter((s) => s.text.trim()).sort((a, b) => a.start - b.start).map((s, i) => ({ id: i + 1, start: Math.max(0, s.start), end: Math.max(s.start, s.end), speakerLabel: s.speaker || "S?", role: "UNKNOWN", text: s.text.trim(), overlap: s.overlap, unclear: s.unclear }));
      if (!segments.length) throw new Error("No speech was found in the recording.");
      return {
        language: raw.language,
        segments,
        quality: { overall: raw.quality.overall, notes: raw.quality.notes, cutOff: raw.call_cut_off },
        provider: provider.name,
        model: provider.model
      };
    } finally {
      await cleanup?.();
    }
  });
}
async function runPipeline(id) {
  if (running.has(id)) return;
  const rec = await getCall(id);
  if (!rec) return;
  running.add(id);
  rec.status = "processing";
  rec.error = void 0;
  rec.stages = rec.stages.filter((s) => s.stage === "uploading");
  rec.transcript = void 0;
  rec.analysis = void 0;
  rec.usage = [];
  try {
    await enter(rec, "transcribing", rec.useSampleTranscript ? "Using the sample transcript (speech-to-text skipped)" : void 0);
    const base = await tracked(rec, "transcribing", () => rec.useSampleTranscript ? loadSampleTranscript(rec) : transcribe(rec));
    await enter(rec, "identifying_speakers");
    const sp = await tracked(rec, "identifying_speakers", () => identifySpeakers(base.segments));
    const warnings = [...sp.warnings];
    if (base.quality.overall === "poor") warnings.push("Audio quality is poor.");
    if (base.quality.cutOff) warnings.push("The call seems to end suddenly.");
    if (base.segments.some((s) => s.overlap)) warnings.push("Some speech overlaps.");
    rec.transcript = { ...base, segments: sp.segments, speakers: sp.speakers, warnings };
    await enter(rec, "analysing");
    const answer = await tracked(rec, "analysing", () => requestAnalysis(rec.transcript, rec.booking));
    await enter(rec, "generating_decision");
    rec.analysis = finaliseDecision(answer, rec.transcript, rec.booking);
    await enter(rec, "done");
    rec.status = "done";
    if (config.deleteAudioAfterAnalysis && !rec.isSample) {
      await deleteAudio(rec);
      await audit({ action: "audio_deleted_after_analysis", callId: id });
    }
    await saveCall(rec);
    await audit({ action: "analysed", callId: id, decision: rec.analysis.decision, rootCause: rec.analysis.result.cancellation_analysis.root_cause_category, initiatedBy: rec.analysis.result.cancellation_analysis.cancellation_initiated_by, oldRulePenalised: rec.analysis.existingRule.penalisedParty, corrected: rec.analysis.existingRule.differsFromNew, confidence: rec.analysis.result.overall_confidence, forcedReview: rec.analysis.forcedReview, model: rec.analysis.model });
  } catch (e) {
    const err = e;
    const last = rec.stages[rec.stages.length - 1];
    if (last && !last.endedAt) {
      last.endedAt = (/* @__PURE__ */ new Date()).toISOString();
      last.ok = false;
    }
    rec.status = "error";
    rec.error = { stage: rec.stage, message: err.message, kind: err instanceof LlmError ? err.kind : void 0 };
    await saveCall(rec);
    await audit({ action: "analysis_failed", callId: id, stage: rec.stage, kind: rec.error.kind });
  } finally {
    running.delete(id);
  }
}
var isRunning = (id) => running.has(id);

// server/src/routes.ts
var keyCache;
async function keyStatus(fresh = false) {
  if (!fresh && keyCache && Date.now() - keyCache.at < 3e5) return keyCache.value;
  const value = await checkGeminiKey();
  keyCache = { at: Date.now(), value };
  return value;
}
var ALLOWED = [".mp3", ".wav", ".m4a", ".webm", ".mp4", ".ogg"];
var upload = multer({
  dest: paths.tmpDir,
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path8.extname(file.originalname).toLowerCase();
    if (ALLOWED.includes(ext) || file.mimetype.startsWith("audio/")) cb(null, true);
    else cb(new Error(`Unsupported file type. Please upload MP3, WAV, M4A or WebM audio.`));
  }
});
function summary(rec) {
  return {
    id: rec.id,
    createdAt: rec.createdAt,
    fileName: rec.fileName,
    isSample: rec.isSample,
    status: rec.status,
    stage: rec.stage,
    durationSec: rec.durationSec,
    decision: rec.analysis?.decision ?? null,
    finalDecision: rec.review?.finalDecision ?? null
  };
}
function publicCall(rec) {
  const { audioFile, ...rest } = rec;
  return { ...rest, hasAudio: Boolean(audioFile) && !rec.audioDeleted, running: isRunning(rec.id) || rec.status === "processing" };
}
function parseBooking(body) {
  if (!body) return void 0;
  const fare = body.displayedFare !== void 0 && body.displayedFare !== "" ? Number(body.displayedFare) : null;
  const pick = (v, ok) => typeof v === "string" && ok.includes(v) ? v : void 0;
  const b = {
    bookingId: typeof body.bookingId === "string" && body.bookingId.trim() ? body.bookingId.trim().slice(0, 60) : void 0,
    displayedFare: fare !== null && Number.isFinite(fare) && fare >= 0 && fare < 1e5 ? fare : null,
    rideAccepted: pick(body.rideAccepted, ["YES", "NO", "UNKNOWN"]),
    cancelledBy: pick(body.cancelledBy, ["CUSTOMER", "DRIVER", "PLATFORM", "UNKNOWN"])
  };
  return b.bookingId || b.displayedFare !== null || b.rideAccepted || b.cancelledBy ? b : void 0;
}
function auth(req, res, next) {
  if (!config.accessToken) return next();
  const header = req.headers.authorization?.replace(/^Bearer\s+/i, "") ?? req.headers["x-access-token"] ?? req.query.token;
  if (header === config.accessToken) return next();
  res.status(401).json({ error: "Access token required." });
}
function apiRouter() {
  const r = express.Router();
  r.use(express.json({ limit: "200kb" }));
  r.get("/health", async (_req, res) => {
    const key = await keyStatus();
    res.json({ ok: true, ffmpeg: await hasFfmpeg(), gemini: { keyValid: key.ok, message: key.message }, config: publicConfig() });
  });
  r.use(auth);
  r.get("/samples", async (_req, res) => {
    const index = JSON.parse(await fs9.readFile(path8.join(config.samplesDir, "index.json"), "utf8"));
    res.json(index);
  });
  r.get("/samples/:sampleId/audio", async (req, res) => {
    const sid = req.params.sampleId.replace(/[^a-z0-9-]/gi, "");
    try {
      const sample = JSON.parse(await fs9.readFile(path8.join(config.samplesDir, `${sid}.json`), "utf8"));
      res.setHeader("Content-Type", "audio/mpeg");
      res.sendFile(path8.join(config.samplesDir, path8.basename(sample.audioFile)));
    } catch {
      res.status(404).json({ error: "Sample not found." });
    }
  });
  r.get("/calls", async (_req, res) => res.json((await listCalls()).map(summary)));
  r.get("/calls/:id", async (req, res) => {
    const rec = await getCall(req.params.id);
    if (!rec) return res.status(404).json({ error: "Call not found." });
    res.json(publicCall(rec));
  });
  r.get("/calls/:id/audio", async (req, res) => {
    const rec = await getCall(req.params.id);
    const audio = rec ? await readAudio(rec) : null;
    if (!rec || !audio) return res.status(404).json({ error: "Audio not available." });
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", audio.contentType);
    if (audio.path) return res.sendFile(audio.path);
    audio.stream.on("error", () => {
      if (!res.headersSent) res.status(500).end();
    });
    audio.stream.pipe(res);
  });
  r.post("/calls", (req, res) => {
    upload.single("audio")(req, res, async (err) => {
      if (err) {
        const msg = err?.code === "LIMIT_FILE_SIZE" ? `File is too large. The limit is ${config.maxUploadMb} MB.` : err.message;
        return res.status(400).json({ error: msg });
      }
      const f = req.file;
      if (!f) return res.status(400).json({ error: "Please choose an audio file." });
      const cleanup = () => fs9.rm(f.path, { force: true });
      const isAudio = await looksLikeAudio(f.path);
      if (isAudio === false) {
        await cleanup();
        return res.status(400).json({ error: "This file does not contain readable audio." });
      }
      const duration = await probeDuration(f.path) ?? (Number(req.body?.durationSec) || null);
      if (duration && duration > config.maxDurationSec) {
        await cleanup();
        return res.status(400).json({ error: `Recording is too long (${Math.round(duration / 60)} min). The limit is ${Math.round(config.maxDurationSec / 60)} min.` });
      }
      const id = newId();
      const booking = parseBooking(req.body);
      const ext = path8.extname(f.originalname).toLowerCase() || ".mp3";
      const audioFile = `${id}${ext}`;
      await saveAudioFromPath(audioFile, f.path, f.mimetype);
      await cleanup();
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const rec = {
        id,
        createdAt: now,
        updatedAt: now,
        source: "upload",
        isSample: false,
        fileName: f.originalname.slice(0, 200),
        mimeType: f.mimetype,
        sizeBytes: f.size,
        durationSec: duration,
        audioFile,
        audioDeleted: false,
        status: "uploaded",
        stage: "uploading",
        stages: [{ stage: "uploading", startedAt: now, endedAt: now, ok: true }],
        reviewHistory: [],
        booking
      };
      await saveCall(rec);
      await audit({ action: "uploaded", callId: id, sizeBytes: f.size });
      res.status(201).json(publicCall(rec));
    });
  });
  r.post("/calls/from-sample/:sampleId", async (req, res) => {
    const sid = req.params.sampleId.replace(/[^a-z0-9-]/gi, "");
    let sample;
    try {
      sample = JSON.parse(await fs9.readFile(path8.join(config.samplesDir, `${sid}.json`), "utf8"));
    } catch {
      return res.status(404).json({ error: "Sample not found." });
    }
    const id = newId();
    const audioFile = `${id}.mp3`;
    const sampleAudioPath = path8.join(config.samplesDir, sample.audioFile);
    await saveAudioFromPath(audioFile, sampleAudioPath, "audio/mpeg");
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const rec = {
      id,
      createdAt: now,
      updatedAt: now,
      source: "sample",
      isSample: true,
      sampleId: sid,
      sampleExpected: sample.expected,
      useSampleTranscript: req.body?.mode === "transcript",
      fileName: `SAMPLE \u2013 ${sample.title}.mp3`,
      mimeType: "audio/mpeg",
      sizeBytes: (await fs9.stat(sampleAudioPath)).size,
      durationSec: sample.durationSec,
      audioFile,
      audioDeleted: false,
      status: "uploaded",
      stage: "uploading",
      stages: [{ stage: "uploading", startedAt: now, endedAt: now, ok: true, note: "Sample recording" }],
      reviewHistory: [],
      booking: req.body?.withBooking === false ? void 0 : sample.booking ?? void 0
    };
    await saveCall(rec);
    res.status(201).json(publicCall(rec));
  });
  r.post("/calls/:id/analyze", async (req, res) => {
    const rec = await getCall(req.params.id);
    if (!rec) return res.status(404).json({ error: "Call not found." });
    const activeRun = rec.status === "processing" && Date.now() - new Date(rec.updatedAt).getTime() < 5 * 6e4;
    if (isRunning(rec.id) || activeRun) return res.status(409).json({ error: "Analysis is already running." });
    if (!config.geminiKey) return res.status(503).json({ error: "The server has no GEMINI_API_KEY. Add it to .env and restart." });
    if (!rec.useSampleTranscript && (!rec.audioFile || rec.audioDeleted)) return res.status(410).json({ error: "The audio was deleted, so this call cannot be analysed again." });
    waitUntil(runPipeline(rec.id));
    res.status(202).json({ ok: true });
  });
  r.post("/calls/:id/review", async (req, res) => {
    const rec = await getCall(req.params.id);
    if (!rec) return res.status(404).json({ error: "Call not found." });
    if (rec.status !== "done" || !rec.analysis) return res.status(409).json({ error: "The call has not been analysed yet." });
    const parsed = ReviewInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid review." });
    try {
      const review = await recordReview(rec, parsed.data);
      res.json({ review, note: review.penaltyHeld ? "Decision recorded. The penalty is on hold until the booking and policy are verified." : "Decision recorded. No penalty has been applied automatically." });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });
  r.delete("/calls/:id/audio", async (req, res) => {
    const rec = await getCall(req.params.id);
    if (!rec) return res.status(404).json({ error: "Call not found." });
    await deleteAudio(rec);
    await saveCall(rec);
    await audit({ action: "audio_deleted_by_user", callId: rec.id });
    res.json(publicCall(rec));
  });
  r.delete("/calls/:id", async (req, res) => {
    if (isRunning(req.params.id)) return res.status(409).json({ error: "Wait for the analysis to finish before deleting." });
    const ok = await deleteCall(req.params.id, "deleted by user");
    if (!ok) return res.status(404).json({ error: "Call not found." });
    res.json({ ok: true });
  });
  return r;
}

// server/src/app.ts
function createApp() {
  const app = express2();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });
  app.use("/api", apiRouter());
  if (!process.env.VERCEL) {
    const web = path9.join(ROOT, "web", "dist");
    if (fs10.existsSync(web)) {
      app.use(express2.static(web));
      app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path9.join(web, "index.html")));
    }
  }
  app.use((err, _req, res, _next) => {
    console.error("[error]", err.message);
    res.status(500).json({ error: "Something went wrong on the server." });
  });
  return app;
}
var app_default = createApp();
export {
  createApp,
  app_default as default
};
