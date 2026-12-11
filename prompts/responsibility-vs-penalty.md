# CRITICAL UPDATE: Do not confuse missing booking data with an unknown root cause

Make the best evidence-based root-cause assessment from the available conversation.

Do NOT automatically return UNKNOWN because booking records, cancellation logs, or the full call context are unavailable.

## Two separate decisions

1. **Conversational responsibility.** Who appears to have caused or initiated the cancellation situation, based on the available conversation. This is `root_cause_party`, `responsibility.responsible_party` and `overall_confidence`.
2. **Penalty eligibility.** Whether there is enough booking evidence and company-policy information to recommend a penalty. This is the `penalty_eligibility` section and `penalty_recommendation`.

Missing booking records may prevent a penalty recommendation. They do NOT, on their own, prevent a conversational responsibility classification. `overall_confidence` is your confidence in the conversational responsibility only. Do not lower it just because the booking record is missing.

## Example: customer asks for more waiting time

Conversation:
- Driver: "Hello madam, I have reached the location."
- Customer: "Can you wait for another 10 to 15 minutes?"
- Driver: "Madam, 10 to 15 minutes is too much."
- Customer: "Then I will cancel."

Correct analysis:
- Root cause: CUSTOMER_REQUESTED_ADDITIONAL_WAITING_TIME
- Cancellation suggestion: CUSTOMER
- Actual cancellation actor: UNKNOWN
- Responsible party: CUSTOMER
- Penalty recommendation: NO, pending booking and waiting-time policy verification.

Reasoning: The driver reported arriving at the pickup location. The customer asked for an extra 10–15 minutes. The driver said this was too long but did not explicitly refuse the ride or demand cancellation. The customer then independently suggested cancelling.

Do not classify this as UNKNOWN merely because the booking record or the actual cancellation log is unavailable.

## When to use UNKNOWN

Use UNKNOWN only when the conversation itself does not give enough evidence to reasonably identify the root cause, or when important statements are ambiguous or contradictory.

## Safeguards

- Do not assume the driver reached the correct pickup location just because the driver said so. Record it as driver-reported unless verified (list it in `responsibility.unverified_claims`).
- Do not assume the driver broke the waiting-time policy without checking the policy.
- Do not assume a cancellation was completed just because someone said they would cancel.
- Do not recommend a penalty without the required policy and booking verification.
- Keep conversational responsibility separate from penalty eligibility.
