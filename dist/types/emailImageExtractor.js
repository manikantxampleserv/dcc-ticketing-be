"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.replaceBase64ImagesWithUrls = void 0;
const uploadBackblaze_1 = require("./uploadBackblaze");
const BASE64_IMG_REGEX = /<img\b[^>]*\bsrc\s*=\s*["']data:(image\/(?:png|jpe?g|gif|webp));base64,([^"']+)["'][^>]*>/gi;
const DATA_SRC_ATTR_REGEX = /\bsrc\s*=\s*(["'])data:image\/(?:png|jpe?g|gif|webp);base64,[^"']+\1/i;
const replaceBase64ImagesWithUrls = (html, ticketNumber, folder) => __awaiter(void 0, void 0, void 0, function* () {
    const matches = Array.from(html.matchAll(BASE64_IMG_REGEX));
    if (matches.length === 0) {
        return { html, imageUrls: [] };
    }
    const uploadedUrls = yield Promise.all(matches.map((match) => (0, uploadBackblaze_1.uploadBase64Image)(match[2], match[1], ticketNumber, folder)));
    let updatedHtml = html;
    for (let i = 0; i < matches.length; i++) {
        const originalTag = matches[i][0];
        let replacementTag = originalTag.replace(DATA_SRC_ATTR_REGEX, `src="${uploadedUrls[i]}"`);
        if (!/\bstyle\s*=/i.test(replacementTag)) {
            const hasExplicitHeight = /\bheight\s*=/i.test(replacementTag);
            const defaultStyle = hasExplicitHeight
                ? "max-width:100%;"
                : "max-width:100%; height:auto;";
            replacementTag = replacementTag.replace(/<img\b/i, `<img style="${defaultStyle}"`);
        }
        updatedHtml = updatedHtml.replace(originalTag, replacementTag);
    }
    return { html: updatedHtml, imageUrls: uploadedUrls };
});
exports.replaceBase64ImagesWithUrls = replaceBase64ImagesWithUrls;
