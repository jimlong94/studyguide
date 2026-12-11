# LCDC Study

A calm, phone-friendly study app for the Texas Licensed Chemical Dependency Counselor exam. That exam is the IC&RC Alcohol and Drug Counselor (ADC) exam.

It is original teaching material. It is not an official guide from HHSC, TCBAP, IC&RC, NAADAC, or SAMHSA, and it is not legal advice. Confirm current rules and fees before you test.

The current build has 28 lessons, 340 original questions, and 103 flashcards.

## What you can do

- Read one short lesson a day, in exam order, then take a 10-question quiz with an explanation for every choice.
- Practice from a bank of original questions tagged by domain.
- Sit a 150-question, 3-hour practice exam shaped like the real test: 125 scored items in the published domain weights, plus 25 unscored tryout items.
- Review missed questions on a spaced schedule.
- Flip flashcards for drug classes, criteria, and Texas rules.
- Track a streak, lessons finished, and scores by domain.
- Export progress and import it on another device. Everything stays in this browser. There is no account and no server.

## Run it on your computer

From this folder:

```bash
python3 scripts/build_content.py
python3 -m http.server 8080 --directory site
```

Open http://localhost:8080 . Do not open `index.html` as a file. The browser will block the lessons.

On an iPhone, after the site is published, use Safari’s Share button and tap **Add to Home Screen**. The app works offline after that first load.

## Publish it (Jim does this)

Deployment is not turned on by this repository alone. After this work is merged to `main`:

1. On GitHub, open **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. The workflow `.github/workflows/pages.yml` runs on every push to `main`. It rebuilds the study files and publishes the `site` folder.
4. The live address will look like `https://jimlong94.github.io/studyguide/`.

You can also run the workflow by hand from the Actions tab once Pages is set to GitHub Actions.

## How the content is organized

- `content/lessons/` holds the lessons as Markdown.
- `content/questions/` holds the question bank as Python data.
- `content/flashcards.json`, `content/resources.json`, and `content/catalog.json` are the other sources.
- `scripts/build_content.py` writes the JSON in `site/data/` that the app actually loads.

To add a lesson, copy an existing Markdown file, keep the front matter, give it the next `order`, and add at least 10 quiz questions whose `lesson` id matches. Then run the build script.

## Exam facts this app uses

From the IC&RC ADC candidate guide based on the 2022 job analysis:

| Domain | Weight | Scored items in the practice exam |
| --- | --- | --- |
| Scientific principles of substance use and co-occurring disorders | 25% | 31 |
| Evidence-based screening and assessment | 20% | 25 |
| Evidence-based treatment, counseling, and referral | 30% | 38 |
| Professional, ethical, and legal responsibilities | 25% | 31 |

The real passing score is a scaled 500 on a scale from 200 to 800. This app cannot reproduce that scale. It shows percent correct by domain, which is what a score report gives you to study from. A personal target of 75% is only a study aid.

Texas rules are cited from 26 TAC Chapter 562, the chapter HHSC uses after the January 31, 2025 transfer out of 25 TAC Chapter 140.
