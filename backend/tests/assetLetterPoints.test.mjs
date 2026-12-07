// Asset letter guideline points stay text after a PDF is built. Run: node backend/tests/assetLetterPoints.test.mjs
import assert from 'node:assert/strict';
import { pointText } from '../utils/assetLetterDoc.js';
assert.deepEqual(['a', { text: 'b' }, { text: [{ text: 'c' }, 'd'] }, null].map(pointText), ['a', 'b', 'cd', '']);
console.log('ok   points read as text, including ones saved as objects');
