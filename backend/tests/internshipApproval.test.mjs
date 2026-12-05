// Internship offer approval covers the wording of the letter. Run: node backend/tests/internshipApproval.test.mjs
import assert from 'node:assert/strict';
import { letterFingerprint, sendBlock } from '../utils/offerApprovalRules.js';
const a = '<div><p style="x">Stipend &#8377;10,000 &ndash; <strong>Asha&rsquo;s</strong> offer</p></div>';
assert.equal(letterFingerprint(a), letterFingerprint('<p>Stipend ₹10,000 – <b>Asha’s</b>&nbsp;offer</p>'));
assert.notEqual(letterFingerprint(a), letterFingerprint(a.replace('10,000', '12,000')));
assert.match(sendBlock([{ status: 'approved', approver_name: 'M', fingerprint: letterFingerprint(a), requested_at: '1' }], letterFingerprint('other')), /changed after M approved/);
console.log('ok   same words, same approval; changed words, not');
