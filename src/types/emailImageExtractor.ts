import { uploadBase64Image } from "./uploadBackblaze";

const BASE64_IMG_REGEX =
  /<img\b[^>]*\bsrc\s*=\s*["']data:(image\/(?:png|jpe?g|gif|webp));base64,([^"']+)["'][^>]*>/gi;
const DATA_SRC_ATTR_REGEX =
  /\bsrc\s*=\s*(["'])data:image\/(?:png|jpe?g|gif|webp);base64,[^"']+\1/i;

export const replaceBase64ImagesWithUrls = async (
  html: string,
  ticketNumber: string,
  folder?: string,
): Promise<{ html: string; imageUrls: string[] }> => {
  const matches = Array.from(html.matchAll(BASE64_IMG_REGEX));
  if (matches.length === 0) {
    return { html, imageUrls: [] };
  }

  const uploadedUrls = await Promise.all(
    matches.map((match) =>
      uploadBase64Image(match[2], match[1], ticketNumber, folder),
    ),
  );

  let updatedHtml = html;
  for (let i = 0; i < matches.length; i++) {
    const originalTag = matches[i][0];
    let replacementTag = originalTag.replace(
      DATA_SRC_ATTR_REGEX,
      `src="${uploadedUrls[i]}"`,
    );

    if (!/\bstyle\s*=/i.test(replacementTag)) {
      const hasExplicitHeight = /\bheight\s*=/i.test(replacementTag);
      const defaultStyle = hasExplicitHeight
        ? "max-width:100%;"
        : "max-width:100%; height:auto;";
      replacementTag = replacementTag.replace(
        /<img\b/i,
        `<img style="${defaultStyle}"`,
      );
    }

    updatedHtml = updatedHtml.replace(originalTag, replacementTag);
  }

  return { html: updatedHtml, imageUrls: uploadedUrls };
};
