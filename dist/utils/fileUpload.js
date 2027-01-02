"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleUploadErrors = exports.uploadMixedFields = exports.uploadMultipleFiles = exports.uploadSingleFile = void 0;
// middleware/fileUpload.ts
const multer_1 = __importDefault(require("multer"));
const path_1 = __importDefault(require("path"));
const allowedFileTypes = {
    images: [".jpg", ".jpeg", ".png", ".gif", ".webp"],
    documents: [
        ".pdf",
        ".doc",
        ".docx",
        ".txt",
        ".xlsx",
        ".xls",
        ".ppt",
        ".pptx",
    ],
    videos: [".mp4", ".avi", ".mkv", ".mov", ".wmv", ".flv"],
    all: [],
};
// Extend allowed types to include all
allowedFileTypes.all = [
    ...allowedFileTypes.images,
    ...allowedFileTypes.documents,
    ...allowedFileTypes.videos,
];
const MAX_UPLOAD_FILE_SIZE = parseInt(process.env.MAX_ATTACHMENT_SIZE || String(25 * 1024 * 1024), 10);
// Configure multer for memory storage (since we're uploading to cloud)
const multerConfig = (0, multer_1.default)({
    storage: multer_1.default.memoryStorage(),
    limits: {
        fileSize: MAX_UPLOAD_FILE_SIZE,
        files: 10, // Maximum 10 files
    },
    fileFilter: (req, file, cb) => {
        // Allow all attachment types unless a specific category param is requested
        const fileType = req.params.fileType;
        if (!fileType ||
            fileType === "all" ||
            !Object.prototype.hasOwnProperty.call(allowedFileTypes, fileType)) {
            cb(null, true);
            return;
        }
        const allowedExtensions = allowedFileTypes[fileType];
        const fileExtension = path_1.default.extname(file.originalname).toLowerCase();
        if (allowedExtensions.length === 0 ||
            allowedExtensions.includes(fileExtension)) {
            cb(null, true);
        }
        else {
            const error = new Error(`Invalid file type. Allowed types: ${allowedExtensions.join(", ")}`);
            error.code = "INVALID_FILE_TYPE";
            cb(error);
        }
    },
});
// Single file upload middleware
const uploadSingleFile = (fieldName = "file") => {
    return multerConfig.single(fieldName);
};
exports.uploadSingleFile = uploadSingleFile;
// Multiple files upload middleware
const uploadMultipleFiles = (fieldName = "files", maxCount = 10) => {
    return multerConfig.array(fieldName, maxCount);
};
exports.uploadMultipleFiles = uploadMultipleFiles;
// Mixed fields upload middleware
const uploadMixedFields = (fields) => {
    return multerConfig.fields(fields);
};
exports.uploadMixedFields = uploadMixedFields;
// Error handling middleware for multer errors
const handleUploadErrors = (error, req, res, next) => {
    if (error instanceof multer_1.default.MulterError) {
        let message = "File upload error";
        switch (error.code) {
            case "LIMIT_FILE_SIZE":
                message = `File too large. Maximum size is ${Math.round(MAX_UPLOAD_FILE_SIZE / (1024 * 1024))}MB`;
                break;
            case "LIMIT_FILE_COUNT":
                message = "Too many files. Maximum is 10 files";
                break;
            case "LIMIT_UNEXPECTED_FILE":
                message = "Unexpected file field";
                break;
            default:
                message = error.message;
        }
        return res.status(400).json({
            success: false,
            message,
            code: error.code,
        });
    }
    else if ((error === null || error === void 0 ? void 0 : error.code) === "INVALID_FILE_TYPE") {
        return res.status(400).json({
            success: false,
            message: error.message,
            code: "INVALID_FILE_TYPE",
        });
    }
    next(error);
};
exports.handleUploadErrors = handleUploadErrors;
