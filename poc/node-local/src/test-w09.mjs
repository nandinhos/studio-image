import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { processImageDeterministic, sha256File } from './sharp-processor.mjs';

const evidenceDir = path.resolve('/home/gacpac/projects/studio-image/evidence/w09-sharp');
fs.mkdirSync(evidenceDir, { recursive: true });

// Use synthetic input from W04 (non-sensitive)
const inputPath = path.resolve('/home/gacpac/projects/studio-image/evidence/codex-runs/w04/input-synthetic.png');
const outputPath = path.join(evidenceDir, 'processed-output.png');

const tStart = performance.now();
const result = await processImageDeterministic({
  inputPath,
  outputPath,
  brightness: 1.15,
  contrast: 1.25,
  saturation: 1.3,
  resize: { width: 384, height: 384, fit: 'cover' },
  rotate: 90,
  textOverlay: {
    text: 'NANDO STUDIO TEST',
    fontSize: 22,
    color: '#FFFFFF',
  },
});

assert.equal(result.originalPreserved, true, 'Original file SHA-256 must remain identical');
assert.notEqual(result.input.sha256, result.output.sha256, 'Output file must differ from input');
assert.equal(result.output.width, 384);
assert.equal(result.output.height, 384);
assert.equal(result.output.format, 'png');

// Verify overwrite guard
let guardTriggered = false;
try {
  await processImageDeterministic({ inputPath, outputPath: inputPath });
} catch (err) {
  guardTriggered = err.message.includes('Original preservation violation');
}
assert.equal(guardTriggered, true, 'Same-path overwrite must throw');

const mem = process.memoryUsage();
const report = {
  test: 'W09-Deterministic-Sharp',
  status: 'PASS',
  totalMs: Math.round((performance.now() - tStart) * 100) / 100,
  rssMB: Math.round((mem.rss / 1024 / 1024) * 100) / 100,
  heapUsedMB: Math.round((mem.heapUsed / 1024 / 1024) * 100) / 100,
  guardTriggered,
  result,
};

fs.writeFileSync(path.join(evidenceDir, 'w09-result.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
