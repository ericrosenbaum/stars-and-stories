# Analysis notes — research groundwork for the Stars & Stories essay

Working notes behind `content/world-dna.md` (the essay published on the site's
`#analysis` page). Not published to the site — `tools/build-site.ts` copies only
`world-dna.md`. This version was prepared 2026-12-27 and replaces the notes of
2026-07-06 (193 stories; see git history).

## Method

- Every one of the 223 transcripts was read in full, in 8 chronological batches.
  Quotes were collected only as exact substrings of a single transcript line and
  re-checked by script against `content/stories/*/story.json` (speaker and age
  included) after the essay was written.
- Counts are regex passes over the `story.json` transcripts. Ages are computed
  from the recording date (US Eastern) and Izzy's birth date, 2022-08-20.
- Literature: scholarly hosts were not reachable from the writing environment.
  Aristotle's *Poetics* and Shedlock's *The Art of the Story-Teller* were read in
  full text; Parry's formula definition and Baker's "Roll dice or say yes" were
  confirmed on Wikipedia. Everything else was confirmed only at abstract or
  search-excerpt level, or cited from general knowledge, and is paraphrased in
  the essay. To check against originals before relying on them: the wording of
  Silvey & MacKeith's criteria; the share of socially shared paracosms in Taylor
  et al. (2020); Marcus et al.'s 2.5% median; Weisberg et al. (2013).

## Corpus facts

- 223 recordings, 327,977 transcript words, 2024-09-20 → 2026-12-01 (2;0 → 4;3).
- Recordings per month peak in March 2025 (23) and April 2025 (20).
- Not father-and-daughter stories, or largely mislabelled: 
  `The_Sleepy-Time_Science_Experiment` (second half is a sleep-podcast),
  `Cosmic_Controls_at_the_Captain_s_Desk` (daytime session with app speech),
  second half of `Mission_to_the_Taco_Space_Station` (Mama labelled Izzy).
  Mama or Nana is labelled "Dad" in parts of a few others (e.g.
  `The_Thirty_Cats_of_Kibble_World`, `The_Magic_Star_Potion…`).

## Per-age table (n; minutes; Izzy words/story; Izzy share; Izzy w/turn; Dad w/turn; Dad turns with "?")

| Age | n | min | Izzy words | share | Izzy w/turn | Dad w/turn | Dad "?" |
|---|---|---|---|---|---|---|---|
| 2;0–2;3 | 2 | 1.7 | 60 | .31 | 4.3 | 9.8 | .57 |
| 2;3–2;6 | 9 | 11.4 | 377 | .27 | 6.6 | 16.0 | .54 |
| 2;6–2;9 | 47 | 10.3 | 384 | .29 | 7.7 | 17.3 | .49 |
| 2;9–3;0 | 18 | 11.9 | 316 | .20 | 6.8 | 22.6 | .50 |
| 3;0–3;3 | 53 | 8.5 | 309 | .29 | 7.8 | 17.1 | .41 |
| 3;3–3;6 | 25 | 11.4 | 524 | .35 | 9.4 | 16.0 | .38 |
| 3;6–3;9 | 27 | 10.1 | 495 | .39 | 8.2 | 12.9 | .38 |
| 3;9–4;0 | 25 | 19.4 | 926 | .38 | 8.8 | 13.5 | .33 |
| 4;0–4;4 | 17 | 16.9 | 795 | .39 | 9.0 | 13.7 | .37 |

## Other counts used in the essay

- Izzy's median turn: 3.5 → 5 → 6 words (flat from 3;0); turns of 20+ words 4% → 11%.
- Lexical diversity (moving-average type–token ratio, 100-word window): Izzy
  .58 → .60; Dad .585 → .64.
- Izzy, per 1,000 of her words, youngest → oldest band: "but" 3.5 → 7–10;
  "if" 0.3 → 3.0; "when" 1.8 → 3.3; said/says 5.6 → 12.6; "I think/know/guess"
  frames 0.3 → 3.6; the word "story/stories" 12.5 → 1.9.
- Over-regularized pasts: about 11 tokens against about 2,550 correct irregular
  pasts (0.4%); the speech recognizer probably normalizes some.
- First recorded uses (Izzy): because 2;0; if, actually 2;4; until, instead,
  "what if" 2;6; unless 2;7; probably 2;11; "once upon a time" 3;0; finally
  3;1; except, "one day" 3;5; suddenly 3;7; "even though" 4;3.
- Reply length after Dad's move (median words; share of "I don't know"), pooled
  by period: statement 6; why/how 6–8 (5–9%); what/who/where 5–6 (5–8%);
  yes/no 4 (2–3%); "do you know/remember…" 1 (27–44%).
- Within a story (196 stories of 5+ minutes), by thirds: Izzy's share .355,
  .325, .298; share of Dad's turns with a question .45, .46, .39.
- "…you'll find out" in Izzy's speech: stories per band 0, 7, 8, 8, 5, 0, 0, 2.
  Izzy turning the question back ("what did X say", "your turn", "you decide"),
  per story: 0, .06, .18, .19, .71, .62, .96, 2.18. "Actually" per 1,000 of her
  words peaks at 3;3–3;6 (3.6). The word "problem" per story, Dad/Izzy:
  1.1/0.5 at 2;0–2;6, 0.1/0.0 at 3;0–3;3, 2.2/1.5 at 4;0+.
- Characters: 684; 543 in one story; 141 in 2+; 29 in 10+. Of 86 in 3+ stories,
  the name is first spoken on tape by Izzy for 61 and by Dad for 25, but the five
  largest (Isabella, Seeker, Hattie, Disco, Dimitar) were first named by Dad.
  Later re-introductions: Izzy 594, Dad 215. Places: 584; re-introductions Dad
  119, Izzy 79. Returning characters per story 1.4 (2;0–2;6) → 6.4 (4;0+).

## Transcription renderings worth knowing

"Star Wars stories" = Stars and Stories; "Yoda" = the Yoto player; "square
roots" = square-its; Thisco/Disco are confused; Catasory/Catasorry vary.

## Vocabulary counts (section 4 of the essay)

Method: tokens are `[a-z]+('[a-z]+)?` from Izzy and Dad lines, cut-off fragments
("s-") dropped; the three excluded recordings above left out. Frequencies are
Zipf values from the Python `wordfreq` library; "rarer" = Zipf below 4.0 (under
about 10 per million), a dictionary word, not a character/place name. Root words
strip `'s`, plural, `-ed`, `-ing` when the stem is itself a known word (rough).

- Izzy 102,571 tokens, 4,687 forms, ~2,550 roots; Dad 215,778 tokens, 5,959
  forms, ~3,350 roots; shared ~2,020; Izzy only ~520; Dad only ~1,330.
- Izzy forms said once: 1,652; in 3+ stories: 1,768.
- Cumulative roots: 770 (2;6), 1,110, 1,447, 1,764, 2,005, 2,112, 2,475,
  2,546 (4;3). New roots per 1,000 of her tokens by band: 118, 39, 34, 25, 17,
  17, 14, 11.
- Forms per random 3,000-token sample (mean of 20 draws), Izzy / Dad by band:
  603/628, 741/735, 705/746, 783/771, 769/775, 751/729, 765/774, 757/751.
- Rarer-word share of tokens, Izzy / Dad by band (%): 4.1/3.6, 5.2/4.4, 7.3/5.6,
  5.4/4.4, 4.9/4.3, 6.1/4.9, 5.0/5.0, 5.1/4.9.
- Izzy's 1,549 rarer forms by first speaker on tape: only Izzy 553; Izzy before
  Dad 536; Dad first 460 (95 of these taken up within the same story; median
  lag 99 days).
- Word groups per 1,000 of her tokens, first → last band: mind 6.9 → 13.0;
  time 3.4 → 9.5; feelings 1.1 → 0.8; number/amount 23.6 → 17.2.
- About 300 of her forms are in no frequency table (errors, names, spell-words).

## CHILDES comparison (section 5 of the essay)

Data: the Eng-NA file of the `phonemetransformers/IPA-CHILDES` dataset on Hugging
Face (a childes-db export; talkbank.org was not reachable). Children identified
by `target_child_id`: Abe 2539 (Kuczaj), Ross 3391 (MacWhinney), Adam 3327 and
Sarah 3348 (Brown), Naomi 3936 (Sachs), Nina 2514 (Suppes), Lily 23495 and Naima
23510 (Providence), Laura 3901 (Braunwald). Ages 23.5–52.5 months; bands of six
months; a band needs 3,000+ child tokens.

Method: CHILDES utterance = one row (`gloss`, capitalized words other than "I"
and xxx/yyy/www dropped). Izzy utterance = a turn split on . ? ! with cut-off
fragments removed. Same tokenizer and regexes for all ten. Over-regularization
uses a fixed list of ~70 regularized forms against ~55 unambiguous correct
irregular pasts (left, ground, saw, felt, found, lost excluded), so Izzy's rate
here (11/1,642 = 0.7%) differs from the 0.4% from the wider list above.

Words per sentence by band (2;0–2;6 … 4;0–4;4): Izzy 4.8, 5.4, 6.0, 6.0, 6.1;
Abe –, 4.0, 4.9, 5.1, 5.2; Ross –, 3.0, 4.1, 4.4, –; Adam 2.0, 2.6, 3.6, 3.9,
4.4; Sarah 1.8, 2.1, 2.7, 3.2, 3.3; Naomi 2.4, 2.9, 3.3; Nina 2.5, 3.1, 3.5;
Lily 2.6, 2.9, 3.0, 3.4; Naima 3.1, 3.7, 3.8, 4.3; Laura 3.0, 4.0, 3.5, 3.2.

Child share of words (%): Izzy 27.9, 25.7, 31.4, 37.5, 38.7; Abe –, 48.1, 55.6,
62.4, 68.3; Ross –, 38.7, 45.9, 48.7; Adam 52.6, 52.0, 61.1, 58.5, 65.9; Sarah
24.8, 28.6, 32.7, 34.6, 40.6; Lily 17.3, 22.6, 27.8, 28.5; Naima 20.7, 24.0,
26.0, 31.3.

Over-regularization, errors / (errors + correct): Izzy 11/1,642 (0.7%); Adam
32/1,626 (2.0%); Sarah 21/898 (2.3%); Ross 14/449 (3.1%); Naima 12/392 (3.1%);
Laura 38/959 (4.0%); Lily 33/523 (6.3%); Naomi 29/284 (10.2%); Nina 61/583
(10.5%); Abe 396/2,332 (17.0%).

Root words at 100,000 child tokens: Izzy 2,518; Abe 2,186; Adam 2,044. At
50,000: Izzy 1,817; Laura 2,121; Lily 2,057; Sarah 1,767; Abe 1,559; Adam
1,494; Nina 1,346. Not used: the rarer-word share, which CHILDES spellings of
baby forms and sound effects inflate for the younger children.
