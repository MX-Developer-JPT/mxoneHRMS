// What every "upload a document" field accepts. Both extensions and MIME types are listed: some Android file
// pickers grey out files when only extensions are given.
export const DOCUMENT_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,.doc,.docx,application/pdf,image/*,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const DOCUMENT_TYPES_TEXT = 'PDF, photo (JPG, PNG, HEIC) and Word files';
export const MAX_UPLOAD_MB = 40;   // the server's limit (routes/upload.js); photos are made smaller before sending
export const tooLarge = (file) => !file.type?.startsWith('image/') && file.size > MAX_UPLOAD_MB * 1024 * 1024;
