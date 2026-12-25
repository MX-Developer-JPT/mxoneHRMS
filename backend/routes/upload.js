import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import sharp from 'sharp';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { one, run } from '../db.js';
import { JWT_SECRET } from './auth.js';
import { isBucketConfigured, buildKey, putToBucket, getFromBucket, presignGet as presignBucketGet } from '../utils/bucket.js';
import { presignGet as presignR2Get } from '../utils/r2.js';

const router = Router();

// Storage priority:
//   1. Railway Bucket (private, S3-compatible + signed URLs) — preferred for documents
//   2. Cloudinary (if configured)
//   3. PostgreSQL bytes — always-available persistent fallback
// All three survive Railway redeploys (unlike the ephemeral container disk).
// Cloudflare R2 was the primary store before switching to Railway Bucket —
// utils/r2.js is kept import-only (read/presign) so files uploaded before
// the switch (storage='r2' rows) still resolve.
const USE_CLOUDINARY = !!(process.env.CLOUDINARY_URL || (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY));

// file_url must be absolute — it gets fetched two ways that both need a real
// scheme+host: server-side (Node's fetch has no browser base-URL to resolve
// a relative path against, e.g. when the recruitment CV parser downloads a
// resume to extract text) and via Google's public Docs-viewer proxy (which
// needs a URL it can reach over the open internet, not a path relative to
// this app). A bare `/api/upload/file/<id>` silently broke both.
const APP_BASE = (process.env.APP_URL || 'https://maxone.maxvoltenergy.com').replace(/\/+$/, '');

const memUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 40 * 1024 * 1024 }, // 40 MB (the client checks this too, so an oversize file gets a clear message)
});

// ── Cloudinary upload helper (v2 SDK) ─────────────────────────────────────
async function uploadToCloudinary(buffer, originalname) {
  const { v2: cloudinary } = await import('cloudinary');
  cloudinary.config(); // reads CLOUDINARY_URL or CLOUDINARY_CLOUD_NAME/API_KEY/API_SECRET

  const ext = path.extname(originalname).replace('.', '').toLowerCase();
  const isImg = ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext);
  const resource_type = isImg ? 'image' : 'raw';

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder: 'maxvolt-hr', public_id: uuidv4(), resource_type },
      (err, result) => (err ? reject(err) : resolve(result))
    );
    stream.end(buffer);
  });
}

if (isBucketConfigured()) console.log('✓ File uploads → Railway Bucket (private, signed URLs)');
else if (USE_CLOUDINARY) console.log('✓ File uploads → Cloudinary');
else console.log('✓ File uploads → PostgreSQL (persistent across redeploys)');

// Optional: identify the uploader if a token is present (uploads stay open so
// the public job-application page can attach resumes without logging in).
function optionalUser(req) {
  const t = req.headers.authorization?.replace('Bearer ', '');
  if (!t) return null;
  try { return jwt.verify(t, JWT_SECRET); } catch { return null; }
}

// ── POST /api/upload ──────────────────────────────────────────────────────
const receive = (req, res, next) => memUpload.single('file')(req, res, (err) => {
  if (!err) return next();
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'This file is larger than 40 MB. Please upload a smaller one.' });
  return res.status(400).json({ error: 'The file did not arrive completely. Please try again.' });
});

router.post('/', receive, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file provided' });

  const id = uuidv4();
  const ext = path.extname(req.file.originalname || '');
  const mime = req.file.mimetype || 'application/octet-stream';
  const uploader = optionalUser(req)?.id || null;

  // Photos straight off a phone camera commonly arrive at 3-8MB / 3000-4000px
  // — far larger than any avatar/detail view actually displays — and were
  // being stored and served at that original size. Downscale (preserving
  // format/transparency, honoring EXIF rotation before it's stripped) before
  // it ever reaches storage. Skipped for GIF (animation would break) and SVG
  // (already vector/tiny). This is what made profile photos across the org
  // chart and employee portal slow to load.
  let fileBuffer = req.file.buffer;
  let fileSize = req.file.size;
  if (/^image\//.test(mime) && mime !== 'image/gif' && mime !== 'image/svg+xml') {
    try {
      const resized = await sharp(req.file.buffer)
        .rotate()
        .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
        .toBuffer();
      if (resized.length > 0 && resized.length < fileBuffer.length) {
        fileBuffer = resized;
        fileSize = resized.length;
      }
    } catch (resizeErr) {
      console.warn('[upload] image resize skipped:', resizeErr.message);
    }
  }

  try {
    // 1. Railway Bucket (private) — store object, keep only a key reference in DB
    if (isBucketConfigured()) {
      try {
        const key = buildKey(id, ext);
        await putToBucket(key, fileBuffer, mime);
        await run(
          "INSERT INTO files(id, filename, mime, size, storage, r2_key, uploaded_by) VALUES($1,$2,$3,$4,'railway',$5,$6)",
          [id, req.file.originalname || `${id}${ext}`, mime, fileSize, key, uploader]
        );
        return res.json({ file_url: `${APP_BASE}/api/upload/file/${id}${ext}`, filename: req.file.originalname, size: fileSize });
      } catch (bucketErr) {
        console.warn('[upload] Railway Bucket failed, falling back:', bucketErr.message);
      }
    }

    // 2. Cloudinary
    if (USE_CLOUDINARY) {
      try {
        const result = await uploadToCloudinary(fileBuffer, req.file.originalname);
        return res.json({ file_url: result.secure_url, filename: result.public_id, size: fileSize });
      } catch (cloudErr) {
        console.warn('[upload] Cloudinary failed, falling back to DB:', cloudErr.message);
      }
    }

    // 3. PostgreSQL bytes — always-available persistent fallback
    await run(
      "INSERT INTO files(id, filename, mime, size, data, storage, uploaded_by) VALUES($1,$2,$3,$4,$5,'db',$6)",
      [id, req.file.originalname || `${id}${ext}`, mime, fileSize, fileBuffer, uploader]
    );
    return res.json({ file_url: `/api/upload/file/${id}${ext}`, filename: req.file.originalname, size: fileSize });
  } catch (err) {
    console.error('Upload error:', err);
    return res.status(500).json({ error: 'Upload failed: ' + err.message });
  }
});

// ── GET /api/upload/file/:id ──────────────────────────────────────────────
// Permanent reference. The :id may carry an extension (uuid.pdf) — strip it.
// R2-backed files redirect to a short-lived signed URL (bucket stays private);
// DB-backed files are streamed directly.
router.get('/file/:id', async (req, res) => {
  // ?download=1 asks the browser to save the file instead of showing it (used by the phone app's "Download" for visitor passes)
  const dispo = req.query.download ? 'attachment' : 'inline';
  try {
    const id = String(req.params.id).replace(/\.[^.]+$/, '');
    const row = await one("SELECT filename, mime, data, storage, r2_key FROM files WHERE id=$1", [id]);
    if (!row) return res.status(404).json({ error: 'File not found' });

    // r2_key holds the object key regardless of which bucket provider stored
    // it — storage tells us which presigner to use. 'railway' is anything
    // uploaded after the Railway Bucket switch; 'r2' is anything uploaded
    // before it, still served straight from R2.
    // Cache-Control on the redirect itself — without it, every repeat view
    // of the same photo (org chart re-render, profile revisit) re-hit this
    // server, re-queried Postgres, and re-signed a fresh bucket URL just to
    // redirect again, instead of the browser reusing what it already has.
    // Capped under the signed URL's own 3600s validity window.
    if (row.storage === 'railway' && row.r2_key) {
      // Stream through the backend. Presigned bucket URLs come back 403
      // SignatureDoesNotMatch, so redirecting to them showed broken photos;
      // header-signed reads (same auth as uploads) work. Presign is only a fallback.
      try {
        const obj = await getFromBucket(row.r2_key);
        res.setHeader('Content-Type', row.mime || obj.ContentType || 'application/octet-stream');
        if (obj.ContentLength != null) res.setHeader('Content-Length', obj.ContentLength);
        res.setHeader('Content-Disposition', `${dispo}; filename="${(row.filename || 'file').replace(/[^ -~]|"/g, '')}"`);
        res.setHeader('Cache-Control', 'private, max-age=86400');
        obj.Body.on('error', () => res.destroy());
        return obj.Body.pipe(res);
      } catch (e) {
        console.warn('[upload] bucket read failed, falling back to presigned URL:', e.message);
        const url = await presignBucketGet(row.r2_key, { expiresIn: 3600 });
        return res.redirect(302, url);
      }
    }
    if (row.storage === 'r2' && row.r2_key) {
      const url = await presignR2Get(row.r2_key, { expiresIn: 3600, filename: row.filename });
      res.setHeader('Cache-Control', 'private, max-age=3000');
      return res.redirect(302, url);
    }

    // DB-stored bytes
    res.setHeader('Content-Type', row.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${dispo}; filename="${(row.filename || 'file').replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    return res.send(row.data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
