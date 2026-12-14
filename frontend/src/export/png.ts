/** Rasterize an SVG track image to a PNG blob at a target width. */

export function pngSize(
  viewWidth: number,
  viewHeight: number,
  targetWidth: number,
): { width: number; height: number } {
  const ratio = viewWidth > 0 ? viewHeight / viewWidth : 1;
  return {
    width: targetWidth,
    height: Math.max(1, Math.round(targetWidth * ratio)),
  };
}

export async function svgToPngBlob(
  svg: string,
  viewWidth: number,
  viewHeight: number,
  targetWidth = 1920,
): Promise<Blob> {
  const url = URL.createObjectURL(
    new Blob([svg], { type: "image/svg+xml;charset=utf-8" }),
  );
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Не удалось загрузить SVG-картинку"));
      image.src = url;
    });
    const { width, height } = pngSize(viewWidth, viewHeight, targetWidth);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas недоступен");
    ctx.drawImage(image, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) =>
          blob ? resolve(blob) : reject(new Error("Не удалось создать PNG")),
        "image/png",
      );
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
