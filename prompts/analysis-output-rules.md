## Notes for this system (added by the app; read together with the prompt above)

### Inputs you receive
- **Company policy**: the cancellation and service policy. Cite only rules that appear in it.
- **Booking record**: data from the booking system when available (displayed fare, whether the ride was accepted, who pressed Cancel). If it says "No booking record available", treat fares and cancellation actions mentioned in the call as VERBAL_STATEMENT only, and set actual_cancellation_confirmed to UNKNOWN unless the call itself makes the action clear (for example "I have cancelled now"). "I will cancel" is a suggestion, not a completed cancellation. A missing booking record affects penalty eligibility, NOT who caused the cancellation: still decide root_cause_party and responsible_party from the conversation.
- **Transcript**: produced by a separate speech-to-text step. Voices are labelled S1, S2, S3 by voice. A separate step suggested a role for each voice; check it yourself from the content. In your output, "speaker_1" means voice S1, "speaker_2" means voice S2, "speaker_3" means voice S3.
- **Call quality notes**: audio quality, overlapping speech, call cut off. Lower your confidence when quality is poor.

### The three separate fields (from the business context)
In "cancellation_analysis" also give:
- "cancellation_initiated_by": CUSTOMER, DRIVER, MUTUAL or UNKNOWN. The party who started or carried out the cancellation itself (pressed Cancel, or said they will cancel and did). Use MUTUAL only when both clearly agreed to cancel together. Use the booking record for who pressed Cancel when it is available.
- "root_cause_party": CUSTOMER, DRIVER, NEITHER or UNKNOWN. The party whose actions CAUSED the cancellation situation. This decides the penalty.
"responsibility.responsible_party" is the recommended responsible party. It must be the same as root_cause_party (or UNKNOWN if you are not confident enough to recommend anyone).

### Penalty eligibility (separate from responsibility)
Also give a top-level "penalty_eligibility" object:
- "status": ELIGIBLE, PENDING_VERIFICATION or NOT_APPLICABLE.
  - NOT_APPLICABLE when responsible_party is NEITHER or UNKNOWN.
  - ELIGIBLE only when ALL are true: a booking record is given, it shows the ride was accepted, it shows the cancellation actually happened (who cancelled in the system is known), and a specific policy rule covers what the responsible party did.
  - Otherwise PENDING_VERIFICATION.
  - Human reviewer confirmation (policy P1) is ALWAYS required for every penalty. It is NOT missing verification and is NOT a reason for PENDING_VERIFICATION. Do not list it in verification_needed.
  - When status is ELIGIBLE, set recommended_party to the responsible party.
- "policy_rules": the IDs of the policy rules that the responsible party appears to have broken (for example ["F1"]). Use only IDs that appear in the policy. Empty list if no rule clearly covers it.
- "verification_needed": short list of what must be checked before any penalty (for example "Booking record: was the ride accepted?", "Cancellation log: who actually cancelled?", "Waiting-time policy for customer requests"). Empty list only when ELIGIBLE.
- "explanation": one short sentence.

When status is not ELIGIBLE, penalty_recommendation.recommended_party must be NONE (when responsible_party is NEITHER), UNKNOWN (when responsible_party is UNKNOWN), or NONE with the action "No penalty for now, pending verification" (when responsible_party is CUSTOMER or DRIVER). Still name the responsible party in responsibility.responsible_party.

In "responsibility" also give "unverified_claims": a list of facts that one party claimed but that are not verified by the booking record (for example "Driver says he reached the pickup location"). Empty list if none.

### Exact value rules for the JSON
- All confidence values are numbers from 0 to 1 (for example 0.85).
- "speaker_3" is required: set it to null when there is no third voice.
- displayed_fare and extra_fare_requested are numbers in rupees, or null.
- root_cause_category must be exactly one of the categories in section 5, or CUSTOMER_REQUESTED_ADDITIONAL_WAITING_TIME (the customer asked the driver to wait longer than the driver accepted, and the cancellation followed). Use LONG_WAITING_TIME when the customer waited too long for the driver.
- Every item in supporting_evidence and contradictory_evidence has these fields: speaker ("CUSTOMER", "DRIVER" or "UNKNOWN"), timestamp (the HH:MM:SS time of the transcript line you quote), original_statement (copied from that transcript line, original language), interpretation, relevance.
- contradictory_evidence holds statements that point the other way or weaken the conclusion. Use an empty list if there are none.
- missing_information is a list of short strings.
- recommended_party must be NONE when responsible_party is NEITHER, and UNKNOWN when responsible_party is UNKNOWN.
- recommended_action is a short sentence. Do not invent penalty amounts.

Return the JSON object only.

### Keep it short
- Write compact JSON on as few lines as possible (no indentation).
- Each text field: one or two short sentences.
- supporting_evidence: the 3 to 6 most important statements. contradictory_evidence: at most 3.
- Quote only the part of a line that matters.
