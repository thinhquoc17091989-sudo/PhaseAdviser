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

// @doppel:req R42 -- a handled risk is not open and leaves its block unchanged; low risks leave it unchanged too
test('handled and low risks leave the block unchanged', () => {
  const risks = [risk('r1', 'high', ['http-api']), risk('r2', 'low', ['maintenance'])];
  const out = decode(overlayDiagram({ svg: SVG, risks, handled: ['r1'] }));
  assert.equal(boxOf(out, 'http-api'), boxOf(SVG, 'http-api'));
  assert.equal(boxOf(out, 'maintenance'), boxOf(SVG, 'maintenance'));
  assert.equal(out, SVG);
});

// @doppel:req R42 -- blocks changed since the CR was first analysed are outlined
test('changed block gets an outline rect, unchanged blocks do not', () => {
  const out = decode(overlayDiagram({ svg: SVG, changedBlocks: new Set(['dock-network']) }));
  const outlines = out.match(/<rect[^>]*data-overlay="changed"[^>]*>/g) || [];
  assert.equal(outlines.length, 1);
  assert.match(outlines[0], /data-overlay-block="dock-network"/);
  assert.match(outlines[0], new RegExp(`stroke="${TOKENS.changed}"`));
  assert.match(outlines[0], /width="178"/); // 170 + 8
  assert.match(outlines[0], /height="96"/); // 88 + 8
});

// @doppel:req R42 -- an SVG without data-block ids is returned unchanged
test('SVG without data-block is returned unchanged', () => {
  const out = overlayDiagram({ svg: SVG_PLAIN, risks: [risk('r1', 'high', ['http-api'])], changedBlocks: ['http-api'] });
  assert.equal(out, SVG_PLAIN);
});

// @doppel:end block=diagram-overlay
