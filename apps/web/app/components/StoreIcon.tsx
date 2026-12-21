"use client";

import Image from "next/image";
import { useState } from "react";
import { storeIcon } from "../catalog/store-icon";
import styles from "./StoreIcon.module.css";

export function StoreIcon({ url, name }: { url?: string | null | undefined; name: string }) {
  const [failed, setFailed] = useState<string>();
  const src = storeIcon(url);
  return (
    <span className={styles.icon} aria-hidden="true">
      {src && failed !== src
        ? <Image alt="" width={64} height={64} loading="lazy" src={src} onError={() => setFailed(src)} />
        : Array.from(name.trim())[0]?.toUpperCase() ?? "?"}
    </span>
  );
}
