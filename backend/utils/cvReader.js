// Reads the text of a CV file (PDF, DOCX, TXT, RTF, HTML) from a URL. Shared by CV parsing, screening and candidate intake.
/** The text of a CV that is already in memory (an upload being read before it is stored). `name` is the file name or URL. */
export async function extractTextFromBuffer(buf, name = '', contentType = '') {
  let resumeText = '';
  let extractionError = '';
  const lowerUrl = String(name).toLowerCase().split('?')[0];
  const isPdf = lowerUrl.endsWith('.pdf') || contentType.includes('pdf') || buf.subarray(0, 5).toString('latin1') === '%PDF-';
  try {
    if (isPdf) {
      const { PDFParse } = await import('pdf-parse');
      const parser = new PDFParse({ data: new Uint8Array(buf) });
      const textResult = await parser.getText();
      await parser.destroy();
      resumeText = (textResult.text || '').replace(/^\s*-- \d+ of \d+ --\s*$/gm, '').trim();
    } else if (lowerUrl.endsWith('.docx') || contentType.includes('officedocument.wordprocessingml') || (buf[0] === 0x50 && buf[1] === 0x4b)) {
      const mammoth = (await import('mammoth')).default;
      const result = await mammoth.extractRawText({ buffer: buf });
      resumeText = (result.value || '').trim();
    } else if (lowerUrl.endsWith('.txt') || contentType.includes('text/plain')) {
      resumeText = buf.toString('utf8').trim();
    } else if (lowerUrl.endsWith('.rtf') || contentType.includes('rtf')) {
      resumeText = buf.toString('latin1').replace(/\\'[0-9a-f]{2}/gi, ' ').replace(/\{\\\*[^}]*\}/g, ' ').replace(/\\[a-z]+-?\d* ?/gi, ' ').replace(/[{}]/g, ' ').replace(/[ \t]+/g, ' ').trim();
    } else if (lowerUrl.endsWith('.html') || lowerUrl.endsWith('.htm') || contentType.includes('text/html')) {
      resumeText = buf.toString('utf8').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    } else if (lowerUrl.endsWith('.doc')) {
      extractionError = 'Old Word (.doc) files cannot be read — please upload a PDF or DOCX copy';
    } else {
      extractionError = 'Unsupported resume file format for text extraction (PDF, DOCX, TXT, RTF and HTML are supported)';
    }
  } catch (e) {
    extractionError = `The file could not be read: ${e.message}`;
  }
  if (resumeText && resumeText.length < 150 && !extractionError) extractionError = 'Only a few words could be read — the CV is probably a scanned image (no OCR is available)';
  if (!resumeText && !extractionError) extractionError = 'Resume file contained no extractable text (likely a scanned/image-only document)';
  return { resumeText, extractionError };
}

export async function extractResumeText(fileUrl) {
  let resumeText = '';
  let extractionError = '';
  if (!fileUrl) return { resumeText, extractionError: 'No resume file on record' };
  // Older/legacy resume_url values were stored as a bare relative path
  // (/api/upload/file/<id>.pdf) — Node's fetch has no browser base-URL to
  // resolve that against and just throws. Normalize to absolute so both old
  // and newly-uploaded (already-absolute) URLs work.
  const APP_BASE = (process.env.APP_URL || 'https://maxone.maxvoltenergy.com').replace(/\/+$/, '');
  const absoluteUrl = /^https?:\/\//i.test(fileUrl) ? fileUrl : `${APP_BASE}${fileUrl.startsWith('/') ? '' : '/'}${fileUrl}`;
  try {
    const fileRes = await fetch(absoluteUrl);
    if (fileRes.ok) {
      const buf = Buffer.from(await fileRes.arrayBuffer());
      ({ resumeText, extractionError } = await extractTextFromBuffer(buf, fileUrl, fileRes.headers.get('content-type') || ''));
    } else {
      extractionError = `Could not download resume file (HTTP ${fileRes.status})`;
    }
  } catch (e) {
    extractionError = `Resume text extraction failed: ${e.message}`;
    console.error('[extractResumeText] failed:', e.message);
  }
  return { resumeText, extractionError };
}
