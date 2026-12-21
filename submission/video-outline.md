# Video slides outline

The plain-text version of `video-slides-lessons.html`, for discussion. Change anything here, then the HTML slides follow.

**Main idea:** a lesson learnt is only useful if it finds the next change by itself. So we map each lesson to the architecture, and when a new CR touches the same parts, the tool brings the lesson to the developer.

Voice: submission/voice/narration.wav (Kokoro, voice af_heart), made from voice/narration.json.

Total: 6 slides, about 93 seconds (the seconds are a first guess).

---

## Slide 1 · The problem: lessons get lost (15 s)

**Title:** We learn the lesson. The next change never sees it.

**Three pains, one box each:**

| Pain | Picture | One line |
|---|---|---|
| Lessons sit in pages nobody opens | A retro page, a postmortem, a 5-why in a folder | Written once, read never. |
| The developer must search for them | A search box with "dock?" "status?" and 40 results | Only if you already know what to look for. |
| A found lesson may not fit | A lesson from another product, crossed out | Not about the software we build now. |

**Tagline:** Same mistake, next sprint.

**Say:** Every team writes lessons learnt. Then they sit in pages nobody opens. You only find one if you know what to search for, and it may not even fit your product. Same mistake, next sprint.

**Open points:**
-

---

## Slide 2 · The idea: map the lesson to the architecture (15 s)

**Title:** Pin every lesson to the parts it is about

**Picture:**
- A lesson card: "Dock count wrong after a terminal reboot", found in: Field
- Arrows from the card to two boxes of the architecture: Dock network, Status page
- Small text on the card: why it happened, when it could happen again, the check

**Tagline:** A lesson with an address, not a page in a folder.

**Say:** Our idea: pin every lesson to the parts of the architecture it is about. This field bug is pinned to Dock network and Status page. Now the lesson has an address, not a folder.

**Open points:**
-

---

## Slide 3 · Why the architecture: one part links the lesson to the change (15 s)

**Title:** One part links the lesson to the change

**Picture, one line:**
- Lesson "Same bike booked by two riders" → pinned to → **Reservations** ← touches ← New CR BIKE-3 "Hold a reservation for 15 minutes"
- Under Reservations, a two-way arrow to the code `src/reservations.js`
- One badge on that arrow: **Doppelgeist keeps this link true**

**Tagline:** Lesson → part ← change. The part must be true to the code.

**Say:** The lesson is pinned to a part. A new change touches the same part, so they meet. This only works if the part is true to the code. Doppelgeist keeps it that way.

**Open points:**
- Mockups of the other variants (A, C): `mockups/slide3-variants.html`.

---

## Slide 4 · A new CR comes in: the lessons find it (25 s)

**Title:** New change, same parts: the lesson shows up by itself

**Picture, in the Jira panel:**
- CR BIKE-3 "Reservation 15 minutes", touches Reservations and Ride service
- The tool lights up the touched parts, then the parts on the likely path
- "Lessons learnt · 3 match this change":

| Found in | Lesson | Why here |
|---|---|---|
| Field | Same bike booked by two riders | Reservations · changed part |
| Test | Bike unlocked without a stored ride | Ride service · changed part |
| Review | Reservation expired while the rider stood at the dock | Reservations · changed part |

- One row opens: watch for, cause then, the check

**How it matches (small print):** a lesson on a changed part counts most, then one on the likely path, then a neighbour. The AI may add "same situation" with a quote from the CR. Top 3 only.

**Tagline:** No search. Only lessons about this software, this change.

**Say:** Now a new change request comes in: hold a reservation for fifteen minutes. Phase Advisor sees that it touches Reservations and Ride service, and shows the three lessons for those parts, right in the Jira ticket. Open one: what to watch for, what happened last time, and the check that catches it. No search. Only lessons about this software, and this change.

**Open points:**
-

---

## Slide 5 · Close the loop: add the lesson where it happened (15 s)

**Title:** A bug today is the lesson for the next CR

**Picture:**
- In the same panel: "Add a lesson"
- One form: what went wrong, found in, parts (already ticked from the CR), the whys, when it could happen again, the check
- The AI helper reads a pasted 5-why, or asks the next "why?"
- Saved as a Confluence page, pinned to the parts

**Tagline:** Learn once, reused on every change to those parts.

**Say:** When a bug happens today, add the lesson right in the panel. A five-why helper fills the form, the parts come from the change, and it is saved to Confluence. Learn once, reuse on every change.

**Open points:**
-

---

## Slide 6 · End card (8 s)

**Title:** Phase Advisor + Doppelgeist

**Two lines:**
- Lessons pinned to the architecture find the next change by themselves.
- Doppelgeist keeps that architecture true.

**Footer:** Codegeist 2026 · Atlassian Forge + Rovo

**Say:** Phase Advisor and Doppelgeist. Lessons that find the next change.

**Open points:**
-

---

## Left out for now (bring back if there is time)

- The phase questions: Design & code, then Verify after "Start verifying" (old slide 3).
- The AI's "this may need a new part" card.
- Settings: refresh, knowledge sources, rule packs.
- The Rovo agent explaining a risk.

---

## New slide? (fill in or delete)

**Title:**

**Picture:**

**Say:**

**Seconds:**
