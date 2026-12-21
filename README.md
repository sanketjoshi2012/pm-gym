# 💪 PM Gym

**Free, self-directed Product Management practice platform — live in portfolio / maintenance mode.**

Built for aspiring Product Managers and career switchers who want to practise product decisions with case studies, quizzes, model answers, and rubric-based AI feedback.

🔗 **[Try PM Gym live](https://sanketjoshi2012.github.io/pm-gym/)**

> **Product status (December 21, 2026):** Active product development and recurring acquisition experiments are **frozen** following the predefined repeat-grading decision rule. The site remains live as a portfolio project. No new product features are planned; occasional case-study content or essential fixes may be maintained within roughly **1–2 hours per week**. See [DEC-025](docs/PRODUCT_DECISIONS.md) and [the analytics decision record](docs/analytics.md#december-21-2026-decision-snapshot).

---

## What's inside

- **Beginner and Intermediate:** Short lessons, five-question quizzes, explanations, and free learning resources.
- **Advanced:** Product case studies with an answer editor, structured rubrics, and model answers.
- **AI grader:** Rubric-based feedback on **five** cases — Netflix, Spotify, FotMob, Cricbuzz, and Swiggy. The homepage features four; Swiggy remains available in Practice.
- **Speak Your Answer:** Browser-supported speech-to-text dictation in the case-study answer editor. Availability and recognition quality depend on the browser; no microphone option appears when unsupported.
- **Revise and regrade:** Edit your saved answer after feedback and request another grade; prior drafts/progress are kept in browser local storage.
- **Other features:** Daily Rep, streak/progress tracking, dark/light mode, and responsive layout.

**Important:** AI feedback is experimental and may be imperfect; treat rubric scores as directional, not authoritative. Answers sent for AI grading go through a Cloudflare Worker to Anthropic. See the live site's privacy disclosures.

---

## Run locally

The frontend is plain HTML, CSS, and JavaScript — no bundler required.

```bash
git clone https://github.com/sanketjoshi2012/pm-gym.git
cd pm-gym
python3 -m http.server 4321
# Open http://localhost:4321
```

You can also use `npx serve .`. The UI and local progress work without a local backend; **live AI grading requires the deployed Cloudflare Worker, valid secrets, and a working network connection**. Do not put Anthropic API keys in client-side files or commits.

## Architecture

- GitHub Pages: static HTML/CSS/JavaScript frontend
- `localStorage`: answers, progress, and streaks per browser
- Cloudflare Worker: server-side Anthropic API proxy with request safeguards
- Mixpanel EU: consent-gated product analytics; Google Analytics is also used for audience measurement
- Browser SpeechRecognition: optional dictation; audio is processed by the browser's speech service, not stored by PM Gym

See [docs/analytics.md](docs/analytics.md) for event definitions and measurement limitations.

---

## Experiment outcome — December 21, 2026

**Question:** Does AI grading bring learners back to revise and regrade the same case?

The pre-committed decision rule was **continue at ≥30% repeat grading**, **freeze at <15%**, and investigate further between those thresholds. The observed original graded-browser cohort was **1 of 7 (14.3%)** with a second grade. The result triggered the **freeze** decision.

| Measure | Observed |
|---|---:|
| Tracked browser IDs, Dec 14–20 | 57 |
| Browser IDs starting any practice, Dec 14–20 | 23 |
| Browser IDs requesting AI grades, Dec 14–20 | 4 |
| Browser IDs receiving AI grades, Dec 14–20 | 4 |
| Second grade in original graded-browser cohort | 1 / 7 (14.3%) |
| Netflix LinkedIn post impressions | 41,534 |
| Netflix LinkedIn link engagements | 259 |

**Caveat:** The Dec 14–20 activity counts and the original graded-browser cohort use different windows and should not be presented as one conversion funnel. Browser IDs are not verified people; some recent grades may be internal testing, and the original cohort is small. The decision is a **resource-allocation freeze**, not proof the product has no demand or that the AI grader is ineffective.

**Outcome:** PM Gym remains live, but new features, new AI grading expansion, and weekly acquisition campaigns are paused. Essential maintenance and occasional editorial case-study updates are allowed within a limited time budget. The principal focus is now job applications and interview preparation.

See [DEC-025 — Product freeze](docs/PRODUCT_DECISIONS.md) and [the analytics decision snapshot](docs/analytics.md#december-21-2026-decision-snapshot).

---

## Contributions

Maintenance-mode contributions are welcome for bug reports, corrections, accessible UX, and occasional high-quality content; please do not assume new feature requests will be implemented.

See [CONTRIBUTING.md](CONTRIBUTING.md). The live About page lists community contributors who consented to public credit.

## Release history

See [CHANGELOG.md](CHANGELOG.md). **Last product feature release: v2.8.1 (December 11, 2026); December 21 is a documentation and strategy update, not a product release.**

## License

[MIT](LICENSE) — free to use, share, and build on.

---

*Built by [Sanket Joshi](https://www.linkedin.com/in/sanket-joshi-897961102/).*
