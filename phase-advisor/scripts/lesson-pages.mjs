#!/usr/bin/env node
// Writes the Confluence storage body of each example lesson, so the pages can be created by hand or with a CLI.
//   node scripts/lesson-pages.mjs examples/lessons/brake-ecu.json out/ecu-lessons
// Each page: title "Lesson: <title>", labels lessons-learnt and phase-advisor-lesson, body from <n>-<slug>.xhtml.
// Nothing is sent anywhere: the script only writes files.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LESSON_FORMAT, LESSON_LABEL, LESSONS_LEARNT_LABEL, lessonPageBody, lessonTitle } from '../src/lessons.js';

const [file, out] = process.argv.slice(2);
if (!file || !out) {
  console.error('Usage: node scripts/lesson-pages.mjs <lessons.json> <output folder>');
  process.exit(2);
}
const { lessons } = JSON.parse(readFileSync(file, 'utf8'));
mkdirSync(out, { recursive: true });
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
const index = [];
lessons.forEach((l, i) => {
  const lesson = { format: LESSON_FORMAT, source: null, reviewedBy: '', kinds: [], ...l, example: true };
  const name = `${String(i + 1).padStart(2, '0')}-${slug(l.title)}.xhtml`;
  writeFileSync(join(out, name), lessonPageBody(lesson));
  index.push({ file: name, title: lessonTitle(lesson), labels: [LESSONS_LEARNT_LABEL, LESSON_LABEL] });
});
writeFileSync(join(out, 'pages.json'), `${JSON.stringify(index, null, 2)}\n`);
console.log(`${index.length} lesson pages written to ${out}`);
