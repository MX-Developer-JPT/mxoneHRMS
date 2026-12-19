// Public: a job applicant uploads their CV on the careers page and gets back what it says, so the application form fills itself.
// The file is read in memory and thrown away here — it is stored only when the application is actually submitted. Nothing is sent to an
// AI service: the reading is done by rules in utils/cvFields.js.
import { Router } from 'express';
import multer from 'multer';
import { extractTextFromBuffer } from '../utils/cvReader.js';
import { readCvFields } from '../utils/cvFields.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 } });
const OK_EXT = /\.(pdf|docx|txt|rtf)$/i;

// at most 12 reads a minute from one address — reading is the expensive part
const hits = new Map();
const limited = (ip) => {
  const now = Date.now(); const arr = (hits.get(ip) || []).filter((t) => now - t < 60000);
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 60000)) hits.delete(k);
  return arr.length > 12;
};

router.post('/read-cv', (req, res) => {
  if (limited(req.ip || 'x')) return res.status(429).json({ success: false, error: 'Too many CVs at once — please wait a minute and try again.' });
  upload.single('file')(req, res, async (err) => {
    if (err) return res.status(400).json({ success: false, error: err.code === 'LIMIT_FILE_SIZE' ? 'That file is larger than 8 MB.' : 'The file could not be received.' });
    const f = req.file;
    if (!f) return res.status(400).json({ success: false, error: 'No file was sent.' });
    const name = String(f.originalname || '');
    if (!OK_EXT.test(name)) return res.json({ success: false, unsupported: true, error: /\.docx?$/i.test(name) ? 'Old Word (.doc) files cannot be read — save it as PDF or DOCX, or fill the form by hand.' : 'Please upload a PDF or DOCX file.' });
    try {
      const { resumeText, extractionError } = await extractTextFromBuffer(f.buffer, name, f.mimetype || '');
      if (!resumeText || resumeText.length < 150) return res.json({ success: false, unreadable: true, error: extractionError || 'No text could be read from this file — it may be a scanned image. Please fill the form by hand.' });
      const r = readCvFields(resumeText, { filename: name });
      const found = Object.entries(r.fields).filter(([, v]) => String(v || '').trim() !== '').length;
      return res.json({ success: true, fields: r.fields, confidence: r.confidence, experience_source: r.experience_source, found, words: r.words, ...(found < 3 ? { warning: 'Very little could be read from this CV — please check every field.' } : {}) });
    } catch (e) {
      console.warn('[careers] CV read failed:', e.message);
      return res.json({ success: false, error: 'This CV could not be read. Please fill the form by hand.' });
    }
  });
});

export default router;
