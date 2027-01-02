import multer from "multer";

const storage = multer.memoryStorage();
const MAX_UPLOAD_FILE_SIZE = parseInt(
  process.env.MAX_ATTACHMENT_SIZE || String(25 * 1024 * 1024),
  10,
);

export const upload = multer({
  storage,
  limits: {
    fileSize: MAX_UPLOAD_FILE_SIZE,
  },
});
