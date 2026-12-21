"use client";

import { QRCodeSVG } from "qrcode.react";

export function DownloadQr({ url }: { url: string }) {
  return <QRCodeSVG value={url} size={148} marginSize={4} level="M" title="Open this page on your Android phone" />;
}
