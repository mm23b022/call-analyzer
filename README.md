# NURA Call Intelligence

This app listens to a customer–driver phone call about a cancelled ride and **recommends** who, if anyone, should be penalised: **Driver**, **Customer**, **Neither**, or **Unknown — human review required**.

A person always makes the final decision. **The system never applies a penalty.**

## The interface

Two inputs, one button, one clear answer. Everything else is hidden until you open it.

**Before analysis**
1. **Upload call recording.** Drag and drop, or browse. MP3, WAV, M4A or WEBM. Shows the file name and length, with a small player. You can replace or remove the file. No recording at hand? "Use a sample call" loads one of the 8 synthetic samples.
2. **Who cancelled the ride?** Driver or Customer. This is who pressed Cancel in the app, **not** who caused it.
3. **Analyse Call.** Enabled only when both are filled in.

**After analysis**
- **WHO SHOULD BE PENALISED?** — DRIVER, CUSTOMER, NEITHER or UNKNOWN (human review required), with a short reason.
- **Penalty status:**
  - *Recommended — Pending human approval*: the call shows who caused it, and the booking and policy checks passed.
  - *Pending verification*: the call shows who caused it, but something must be checked before any penalty.
  - *No penalty recommended*: Neither or Unknown.
- Five sections, all closed by default:
  1. **View Transcript** — timestamps, Customer/Driver labels, Tamil script kept as spoken. Click a line to play from there.
  2. **View Root Cause Analysis** — what happened, the root cause, and who cancelled vs. who suggested it vs. who caused it vs. who is responsible.
  3. **View Supporting Evidence** — exact quotes with speaker and timestamp, why each one matters, and whether it was found in the transcript.
  4. **View AI Confidence & Review** — confidence, missing information, whether human verification is needed, limitations, and the human decision form (approve or change).
  5. **View Technical Details (JSON)** — the structured AI analysis, or the full API response, with a Copy button.

**How "Who cancelled the ride?" is used.** It is sent as booking metadata (`cancelledBy`). The AI is told who pressed Cancel, but it decides responsibility from the conversation. The app also sends `rideAccepted: YES`, because a driver–customer call only happens after a driver has accepted the booking. Without that, the penalty checks could never pass and every result would say "Pending verification". To change this, edit `analyse()` in `web/src/components/NewCall.tsx`.

## Why this exists: who pressed Cancel ≠ who caused it

**Today's NURA rule:** whoever presses Cancel gets the penalty.

This is often unfair. Example: the driver asks for ₹150 extra, the customer refuses, and the customer presses Cancel. The old rule penalises the customer, even though the driver caused it.

**This system decides by the root cause, not by who pressed Cancel.** Every result shows three separate fields:

| Field | Values | Meaning |
|---|---|---|
| Cancellation initiated by | CUSTOMER / DRIVER / MUTUAL / UNKNOWN | Who started or pressed the cancel |
| Actual root cause | CUSTOMER / DRIVER / NEITHER / UNKNOWN | Whose action really caused it |
| Recommended responsible party | CUSTOMER / DRIVER / NEITHER / UNKNOWN | Who should get the penalty (always follows the root cause) |

Rules the server enforces:

- The penalty follows the **root cause**, never the initiator.
- If the root cause is **UNKNOWN**: no customer penalty, no driver penalty, and **human review is required**.
- If the model's responsible party doesn't match its root cause, the case goes to human review.

The server still works out who the old rule would penalise (`existingRule` in the JSON), but the new interface does not show it on the main screen.

The full business context given to the model is in `prompts/business-context.md`.

## Two separate decisions: who caused it, and can a penalty be applied

A missing booking record is **not** a reason to say "Unknown".

1. **Who caused it (from the conversation).** The AI always gives its best evidence-based answer from what was said. It uses Unknown only when the call itself is unclear, cut off or contradictory.
2. **Can a penalty be applied (booking record + policy).** The server allows a penalty only when ALL of these are true:
   - a booking record shows the ride was accepted,
   - the booking record shows who actually cancelled,
   - the AI cites a rule ID that really exists in the policy file (for example `F1`),
   - the AI raised no other doubts (for example "confirm the waiting-time policy").

   Otherwise the result is **Penalty pending verification**: the responsible party is still shown, but the penalty is **No (on hold)**, with a list of what to check.

**Example:** the driver says "I have reached", the customer asks him to wait 10–15 more minutes, the driver says that is too long, and the customer says "Then I will cancel". There is no booking record. The result is:
- Root cause: customer asked the driver to wait longer
- Responsible party: **Customer**
- Penalty: **No, pending verification** (booking record, the driver's arrival, the waiting-time policy)

Other safeguards:
- Facts only one side claims (for example "I have reached the pickup") are listed as **"Said in the call, not verified"**.
- "I will cancel" or "I am cancelling" is not treated as proof that the cancellation happened.
- **Human review:** if the penalty is pending, the reviewer must tick "I checked the booking record and the policy" before the penalty is recorded. If they don't tick it, the decision is saved and the penalty stays on hold.

The rules given to the model are in `prompts/responsibility-vs-penalty.md`. The server checks are in `checkPenaltyEligibility()` in `server/src/modules/analysis/validate.ts`.

## How it works

```
Upload ─▶ Speech-to-text ─▶ Identify speakers ─▶ Analyse ─▶ Generate decision ─▶ Human review
         (audio model)      (customer / driver)   (LLM +     (server-side checks)
                                                   policy)
```

**One key for everything.** Every AI step uses Google's Gemini API with the same `GEMINI_API_KEY`:

| Step | Model setting | Default | Backup |
|---|---|---|---|
| Speech-to-text | `TRANSCRIPTION_MODEL` | `gemini-3.1-flash-lite` (hears the audio) | `gemini-3.5-flash-lite` |
| Speaker identification | `SPEAKER_MODEL` | `gemini-3.5-flash-lite` | `gemini-3.1-flash-lite` |
| Root-cause analysis and final penalty recommendation | `ANALYSIS_MODEL` | `gemini-3.8-flash` | `gemini-3.6-flash` |

- Requests go to `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` (Gemini's OpenAI-compatible endpoint).
- The key is read on the server and added to requests in one function (`geminiHeaders()` in `server/src/lib/gemini.ts`). The browser never sees it.
- If a model is missing, busy or out of quota, the app moves to that step's backup model.
- There are no other AI keys or services. Old settings such as `OPENROUTER_API_KEY`, `TRANSCRIPTION_PROVIDER` or non-Gemini model names are ignored, and the server prints a note if it finds them.
- At start-up the server checks the key and the model names with Google and prints the result. The app also shows a red banner if the key is rejected.

1. **Upload.** MP3, WAV, M4A or WebM, up to 25 MB and 15 minutes. The server checks that the file really contains audio and reads its duration.
2. **Speech-to-text** (`server/src/modules/transcription/`). Returns timestamped lines, with voices labelled `S1`, `S2`… and nothing more. It never guesses who is the customer.
   - Gemini does this, using the same key (default `gemini-3.1-flash-lite`, with a backup model).
3. **Identify speakers** (`modules/speakers.ts`). A small model decides which voice is the customer and which is the driver, using what each person says. Gender, accent and tone are not used.
   - If there is only one voice, or the roles are unclear, the role is set to **Unknown**.
4. **Analyse** (`modules/analysis/analyze.ts`). The analysis model gets:
   - the speaker-labelled transcript,
   - the call quality notes,
   - the cancellation policy,
   - the **booking record**, if you give one (app fare, whether the ride was accepted, who cancelled in the app).

   Prompts and format:
   - The business context is `prompts/business-context.md`.
   - Responsibility vs. penalty rules are in `prompts/responsibility-vs-penalty.md`.
   - The system prompt is `prompts/analysis-system-prompt.md`.
   - `prompts/analysis-output-rules.md` adds app-specific notes, for example timestamps on every quote.
   - The model must return the exact JSON in `modules/analysis/schema.ts`.

   The model works out three things separately:
   - who **caused** the cancellation (the root-cause category and the responsible party),
   - who first **suggested** cancelling,
   - who **pressed cancel**, and whether that is confirmed.

   Without a booking record, "pressed cancel" is confirmed only if someone says it clearly on the call.
5. **Generate decision** (`modules/analysis/validate.ts`). The server checks the model's answer before anyone sees it:
   - The JSON must match the schema. Misplaced sections are moved back into place automatically. A cut-off answer is asked for again, and other errors get one repair attempt.
   - The dashboard outcome follows `responsible_party`: DRIVER, CUSTOMER, NEITHER, or UNKNOWN (which means human review).
   - The penalty can only name the responsible party, or none.
   - The analysis's own speaker roles are compared with the speaker step. If they disagree, the call goes to human review.
   - Every evidence quote is checked against the transcript (same time, same words, same speaker). Quotes that don't match are marked **Not verified**.
   - The case goes to **Human review required** if any of these happen:
     - confidence is below `CONFIDENCE_THRESHOLD`
     - no evidence can be matched to the transcript
     - the customer and driver can't be told apart

     The model's original suggestion stays visible to the reviewer.
6. **Human review** (`modules/review.ts`). The reviewer listens to the call next to a synced transcript, then confirms or changes the decision.
   - Changing it requires a written reason.
   - Every decision goes into an audit log.

## Run it on your computer

**1. Install the tools (one time)**
- **Node.js 20 or newer** from https://nodejs.org. Check it with `node -v`.
- **ffmpeg**:
  - Mac: `brew install ffmpeg`
  - Windows: `winget install ffmpeg`
  - Linux: `sudo apt install ffmpeg`

  Check it with `ffmpeg -version`. You may need to reopen the terminal after installing.

**2. Unzip and open a terminal in the folder**
```bash
cd call-analyzer
```

**3. Add your Gemini API key**
```bash
cp .env.example .env          # Windows PowerShell: copy .env.example .env
```
Get a key at **aistudio.google.com/apikey**. Open `.env` in any text editor, set `GEMINI_API_KEY=...`, then save. Leave the other lines as they are.

**4. Install the packages (one time)**
```bash
npm run install:all
```

**5. Start the app**
```bash
npm run dev
```
Wait until you see `Call analysis server on http://localhost:8787`, then open **http://localhost:5173** in your browser.

**6. Try it**
- Upload a recording (or click **Use a sample call**), choose who cancelled, then click **Analyse Call**.
- Each call takes about 15–40 seconds.

**7. Stop it** with `Ctrl + C` in the terminal.

**Optional: check the accuracy from the terminal**
```bash
npm run test:samples -- --audio
```
This runs all 7 sample calls and prints the result and time for each.

**Optional: run it as one server** (for example on a shared machine)
```bash
npm run build
npm start                     # app and API together on http://localhost:8787
```

**If something goes wrong**

| You see | Fix |
|---|---|
| "The server has no GEMINI_API_KEY" | `.env` is missing or the key is empty. Fix it and restart `npm run dev`. |
| "Google rejected GEMINI_API_KEY …" | The key is wrong, deleted or expired. Make a new one in Google AI Studio, put it in `.env` and restart. |
| "Google refused this request (403 …)" | The Gemini API is not enabled for the key's project, or the key is restricted. Check the key in Google AI Studio. |
| "Gemini quota or rate limit reached (429 …)" | The free tier has per-minute and per-day limits. Wait, or turn on billing for the project in Google AI Studio. |
| "Gemini model … was not found" | That model name is wrong or not available to your key. Check the names in `.env`. |
| Some formats fail to read | Install ffmpeg (step 1) and restart. |
| Port 5173 or 8787 already in use | Close the other app using it, or change `PORT` in `.env`. |

The Gemini API key stays in the backend `.env`:

- The browser only calls `/api/...` on your own server.
- The key never appears in frontend code or in browser network requests.

## Models

All models are Gemini models, and all can be changed in `.env` (see the table under "How it works").

- Speech-to-text and speaker identification use the fast, low-cost Flash-Lite models.
- The analysis and decision step uses `gemini-3.8-flash`, a stronger model, because it is the hardest step.
- Each call's results show which models were used and the time taken. Gemini does not return a price, so check cost on the usage page in Google AI Studio.
- Audio counts as about 32 tokens per second, so a 2-minute call is about 3,800 input tokens for speech-to-text.

**Accuracy.** The earlier version (Gemini for speech-to-text, Claude Haiku for analysis) got 14 of 14 sample runs right. The all-Gemini analysis has not been tested on the samples yet. Run `npm run test:samples -- --audio` once your key is in `.env`, and check that all 7 come out right before real use.

For hard calls (very noisy, heavy Tamil), try `TRANSCRIPTION_MODEL=gemini-3.8-flash`.

## Try it with the sample calls

The app includes 8 **sample** calls. They are written scripts read by synthetic voices (see `scripts/generate_samples.py`), so no real people are involved. The samples are clearly labelled everywhere in the app.

| Sample | Language | Booking record | Expected | Penalty |
|---|---|---|---|---|
| Driver asks for extra money | English + some Tamil | Yes | Driver responsible | Allowed (driver) |
| Customer changes plan | Tamil–English mix | Yes | Customer responsible | Allowed (customer) |
| Driver refuses the destination | Tamil–English mix | No | Driver responsible | Pending verification |
| Road closed, both agree to cancel | English | Yes | Neither responsible | Not applicable |
| Vehicle breaks down on the way | English + some Tamil | Yes | Neither responsible | Not applicable |
| Poor line and cut-off call | English + some Tamil | No | Human review required | Not applicable |
| Wrong pickup and too many people | Tamil–English mix | Yes | Customer responsible | Allowed (customer) |
| Customer asks driver to wait 15 minutes | English + some Tamil | No | Customer responsible | Pending verification |

The samples vary which person speaks first and which voice belongs to whom, to check that speaker identification doesn't take shortcuts.

In the app, **Use a sample call** loads a sample's audio into the uploader and pre-selects who cancelled from its booking record. It then runs through the normal upload and full pipeline.

From the command line (this also offers a transcript-only mode that skips speech-to-text):

```bash
npm run test:samples              # transcripts only
npm run test:samples -- --audio   # full pipeline from audio
npm run test:samples -- --both
```

Results are saved to `data/sample-test-results.json`.

**Test results with the current prompt and default models (December 2026):**

| Run | Decision | Root cause | Suggested by | Pressed cancel | Penalty status |
|---|---|---|---|---|---|
| From audio, with booking records | 8/8 | 8/8 | 8/8 | 8/8 | 8/8 |
| From transcripts, with booking records | 8/8 | 8/8 | 8/8 | 8/8 | 8/8 |
| From transcripts, no booking records | 8/8 | 8/8 | 8/8 | 8/8 | 8/8 |

- **No booking records:** every call still got the right responsible party. Every penalty went to "pending verification". No cancellation was marked confirmed just because someone said "I will cancel".
- **Old rule vs. this system:** in 3 of 8 calls the old rule would penalise the wrong person. This system corrects them:
  - Driver asks for extra money: old rule penalises the customer (who pressed Cancel) → this system: driver.
  - Road closed: old rule penalises the driver → this system: no one.
  - Vehicle breaks down: old rule penalises the driver → this system: no one.
- Every evidence quote was matched back to the transcript.
- These results are from the earlier version (Claude Haiku for analysis). Each call took about 15–25 seconds.

Add `--no-booking` to the test command to test from the call alone. The previous prompt is kept in `prompts/archive/`.

Seven scripted calls is a small test. Run your own real, labelled calls before trusting the accuracy.

## Privacy safeguards

- Recordings, transcripts and decisions are stored only on this server, in `data/`.
- **Retention.** Calls are deleted automatically after `RETENTION_DAYS` (default 30). The check runs at start-up and every hour.
- `DELETE_AUDIO_AFTER_ANALYSIS=true` removes the recording as soon as the analysis finishes. Reviewers can also delete the audio, or the whole call, from the app at any time.
- **PII masking.** `REDACT_PII=true` (the default) masks phone numbers, emails, UPI IDs and OTPs before the transcript is sent for analysis. The audio itself still goes to Google for speech-to-text.
  - On Google's free tier, Google may use your prompts and audio to improve its products. With billing turned on (paid tier), it does not. Use the paid tier for real customer calls.
- `ACCESS_TOKEN` puts a shared token in front of the API.
- **Audit log.** `data/audit.log` records uploads, analyses, review decisions and deletions. It contains no transcript text or audio.

## Fairness rules built in

- Who pressed cancel is recorded separately from who caused the cancellation.
- Tone and emotion are shown only as context, and the model is told never to decide on them. The same goes for accent, language, code-mixing and speaking style.
- Allegations ("he asked for more money") are treated differently from direct evidence ("give 100 rupees extra").
- Policy violations may only cite rules that exist in the policy file.
- Unclear, cut-off or contradictory calls go to human review.

## Important before real use

- `policy/cancellation-policy.md` is a **sample policy**. Replace it with your company's approved policy.
- Tamil-heavy and noisy real calls are harder than the samples. Test with real, labelled calls, and keep the human review step.

## Project layout

```
prompts/                   system prompts (analysis, transcription, speaker roles)
policy/                    cancellation policy given to the AI (sample)
samples/                   sample audio + ground-truth transcripts (synthetic)
scripts/generate_samples.py  rebuilds the sample audio (offline TTS)
server/src/
  config.ts                all settings from .env
  lib/gemini.ts            Gemini API client: one key, timeouts, retries, backup models, JSON fallback
  modules/transcription/   speech-to-text with Gemini
  modules/speakers.ts      customer / driver identification
  modules/analysis/        prompt + schema + server-side validation
  modules/review.ts        human decision + override
  pipeline.ts              runs the stages and saves progress
  store.ts                 file storage, retention, audit log
  routes.ts                REST API
  tools/runSamples.ts      sample accuracy test
web/src/
  App.tsx                  header, routing (#/ and #/call/:id)
  components/NewCall.tsx   the two inputs and the Analyse button
  components/Uploader.tsx  drag-and-drop upload, replace/remove, playback
  components/CallScreen.tsx  progress, the final decision, the five sections
  components/Sections.tsx  transcript, root cause, evidence, confidence, JSON
  components/Review.tsx    human decision (approve or change)
  lib/outcome.ts           maps the server's checked result to the headline and penalty status
```

## API

| Method | Path | What it does |
|---|---|---|
| GET | `/api/health` | Server status and non-secret settings |
| GET | `/api/samples` | List the sample calls |
| GET | `/api/samples/:id/audio` | A sample's recording (used by "Use a sample call") |
| POST | `/api/calls` | Upload audio (form field `audio`). Optional fields: `bookingId`, `displayedFare`, `rideAccepted` (YES/NO), `cancelledBy` (CUSTOMER/DRIVER/PLATFORM) |
| POST | `/api/calls/from-sample/:id` | Create a call from a sample. Body: `{ "mode": "audio" \| "transcript", "withBooking": true }` |
| POST | `/api/calls/:id/analyze` | Start the pipeline (runs in the background) |
| GET | `/api/calls/:id` | Status, transcript, analysis and review |
| GET | `/api/calls/:id/audio` | Stream the recording |
| POST | `/api/calls/:id/review` | `{ decision, reason, reviewer }`. Records the final decision only. |
| DELETE | `/api/calls/:id/audio` | Delete the recording, keep the rest |
| DELETE | `/api/calls/:id` | Delete everything for this call |
