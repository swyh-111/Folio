import {
  Archive,
  File,
  FileAudio,
  FileText,
  Film,
  Folder,
  Image as ImageIcon,
} from "lucide-react";
import type { FileKind } from "../types/fs";

interface FileIconProps {
  kind: FileKind;
  size?: number;
  className?: string;
}

export function FileIcon({ kind, size = 18, className }: FileIconProps) {
  switch (kind) {
    case "folder":
      return <Folder size={size} className={`icon-folder ${className ?? ""}`} />;
    case "image":
      return <ImageIcon size={size} className={`icon-image ${className ?? ""}`} />;
    case "video":
      return <Film size={size} className={`icon-video ${className ?? ""}`} />;
    case "audio":
      return <FileAudio size={size} className={`icon-audio ${className ?? ""}`} />;
    case "archive":
      return <Archive size={size} className={`icon-archive ${className ?? ""}`} />;
    case "document":
      return <FileText size={size} className={`icon-doc ${className ?? ""}`} />;
    default:
      return <File size={size} className={`icon-other ${className ?? ""}`} />;
  }
}
