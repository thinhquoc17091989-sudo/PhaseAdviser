import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { overlayDiagram, TOKENS } from '../src/diagram-overlay.js';

// @doppel:begin block=diagram-overlay req=R42 design=codegeist-phase-advisor/evidence/analysis

const dir = new URL('./fixtures/bike-share/', import.meta.url);
const SVG = readFileSync(new URL('bike-share.svg', dir), 'utf8');
const SVG_PLAIN = readFileSync(new URL('bike-share-no-blocks.svg', dir), 'utf8');

const decode = (uri) => {
  assert.ok(uri.startsWith('data:image/svg+xml;base64,'));
  return Buffer.from(uri.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8');
};

/** The first <rect> of the block's <g data-block="id"> element. */
const boxOf = (svg, id) => new RegExp(`<g data-block="${id}"[^>]*>\\s*(<rect[^>]*>)`).exec(svg)[1];

const risk = (id, severity, blocks) => ({ id, severity, blocks });

// @doppel:req R42 -- a block with a high open risk is red
test('high severity block gets the red fill and stroke', () => {
  const out = decode(overlayDiagram({ svg: SVG, risks: [risk('r1', 'high', ['http-api'])] }));
  const box = boxOf(out, 'http-api');
  assert.match(box, new RegExp(`fill="${TOKENS.high.fill}"`));
  assert.match(box, new RegExp(`stroke="${TOKENS.high.stroke}"`));
  // other blocks keep their original box
  assert.equal(boxOf(out, 'riding'), boxOf(SVG, 'riding'));
});

// @doppel:req R42 -- a block whose highest open risk is medium is amber, and high wins over medium
test('medium severity block is amber and the highest severity wins', () => {
  const risks = [risk('r1', 'medium', ['riding', 'http-api']), risk('r2', 'high', ['http-api']), risk('r3', 'low', ['riding'])];
  const out = decode(overlayDiagram({ svg: SVG, risks }));
  assert.match(boxOf(out, 'riding'), new RegExp(`fill="${TOKENS.medium.fill}"`));
  assert.match(boxOf(out, 'riding'), new RegExp(`stroke="${TOKENS.medium.stroke}"`));
  assert.match(boxOf(out, 'http-api'), new RegExp(`fill="${TOKENS.high.fill}"`));
});

// @doppel:req R42 -- high reads stronger than medium: a deeper fill, a thicker border and the severity for the frame
test('a high block is drawn stronger than a medium one and carries its severity', () => {
  const out = decode(overlayDiagram({ svg: SVG, risks: [risk('r1', 'high', ['riding']), risk('r2', 'medium', ['http-api'])] }));
  assert.ok(TOKENS.high.width > TOKENS.medium.width);
  assert.match(boxOf(out, 'riding'), new RegExp(`stroke-width="${TOKENS.high.width}"`));
  assert.match(boxOf(out, 'http-api'), new RegExp(`stroke-width="${TOKENS.medium.width}"`));
  assert.match(out, /<g data-block="riding"[^>]*data-severity="high"/);
  assert.match(out, /<g data-block="http-api"[^>]*data-severity="medium"/);
  assert.doesNotMatch(out, /<g data-block="maintenance"[^>]*data-severity/);
  // a deeper red than the pale danger background
  assert.notEqual(TOKENS.high.fill, '#FFECEB');
});

// @doppel:req R42 -- a handled risk is not open and leaves its block unchanged; low risks leave it unchanged too
test('handled and low risks leave the block unchanged', () => {
  const risks = [risk('r1', 'high', ['http-api']), risk('r2', 'low', ['maintenance'])];
  const out = decode(overlayDiagram({ svg: SVG, risks, handled: ['r1'] }));
  assert.equal(boxOf(out, 'http-api'), boxOf(SVG, 'http-api'));
  assert.equal(boxOf(out, 'maintenance'), boxOf(SVG, 'maintenance'));
  assert.equal(out, SVG);
});

// @doppel:req R42 -- an SVG without data-block ids is returned unchanged
test('SVG without data-block is returned unchanged', () => {
  const out = overlayDiagram({ svg: SVG_PLAIN, risks: [risk('r1', 'high', ['http-api'])] });
  assert.equal(out, SVG_PLAIN);
});

// @doppel:end block=diagram-overlay
