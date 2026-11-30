import { uploadBase64Image } from "./uploadBackblaze";

const BASE64_IMG_REGEX =
  /<img[^>]+src=["']data:(image\/[^;]+);base64,([^"']+)["'][^>]*>/gi;

export const replaceBase64ImagesWithUrls = async (
  html: string,
  ticketNumber: string
): Promise<{ html: string; imageUrls: string[] }> => {
  const matches = Array.from(html.matchAll(BASE64_IMG_REGEX));
  if (matches.length === 0) {
    return { html, imageUrls: [] };
  }

  const uploadedUrls = await Promise.all(
    matches.map((match) => uploadBase64Image(match[2], match[1], ticketNumber)),
  );

  let updatedHtml = html;
  for (let i = 0; i < matches.length; i++) {
    updatedHtml = updatedHtml.replace(
      matches[i][0],
      `<img style="max-width:100%; height:auto;" src="${uploadedUrls[i]}" />`,
    );
  }

  return { html: updatedHtml, imageUrls: uploadedUrls };
};
