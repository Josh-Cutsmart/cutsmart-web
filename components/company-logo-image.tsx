"use client";

import { useState, type CSSProperties } from "react";
import { readSavedLogo, saveLogo } from "@/lib/saved-logo";

// The company's logo in the sidebar and the phone's menu: from the copy kept on this device (lib/saved-logo.ts) once it's been
// loaded, and its space kept for it from the start — so the buttons under it never move down as it comes in. Give it
// key={url}: another logo starts over.
export function CompanyLogoImage({ url, alt, className, style }: { url: string; alt: string; className?: string; style?: CSSProperties }) {
  const [saved] = useState(() => readSavedLogo(url));
  // The copy wouldn't show: the logo itself. That wouldn't either: nothing.
  const [showing, setShowing] = useState<"copy" | "logo" | "nothing">(saved?.picture ? "copy" : "logo");
  if (showing === "nothing") return null;
  return (
    <img
      src={showing === "copy" && saved ? saved.picture : url}
      alt={alt}
      width={saved?.width}
      height={saved?.height}
      decoding="sync"
      className={className}
      style={style}
      onLoad={(event) => {
        if (showing === "logo") void saveLogo(url, event.currentTarget.naturalWidth, event.currentTarget.naturalHeight);
      }}
      onError={() => setShowing(showing === "copy" ? "logo" : "nothing")}
    />
  );
}
