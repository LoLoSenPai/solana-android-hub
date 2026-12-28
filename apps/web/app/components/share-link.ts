type ShareTarget = {
  share?: (data: { title: string; url: string }) => Promise<void>;
  clipboard?: { writeText: (text: string) => Promise<void> };
};

export async function shareLink(target: ShareTarget, data: { title: string; url: string }): Promise<"shared" | "copied" | "manual" | "cancelled"> {
  if (typeof target.share === "function") {
    try {
      await target.share(data);
      return "shared";
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return "cancelled";
    }
  }
  return copyText(target, data.url);
}

export async function copyText(target: ShareTarget, text: string): Promise<"copied" | "manual"> {
  try {
    if (!target.clipboard?.writeText) return "manual";
    await target.clipboard.writeText(text);
    return "copied";
  } catch {
    return "manual";
  }
}
