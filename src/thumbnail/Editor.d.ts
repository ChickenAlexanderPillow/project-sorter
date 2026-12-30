export function ThumbnailEditor(props: {
  clientPath: string;
  initialView?: "Artwork" | "Description" | "Transcript";
  active?: boolean;
  advanced?: boolean;
  localClient?: {
    projectRoot: string;
    type: string;
    identity: import("../components/clientIdentity").ClientIdentity;
    sponsored?: boolean;
    clean?: {
      version: number;
      filename: string;
      relative_path: string;
      size?: number | null;
      added_at: string;
    };
  };
  ideas?: string[];
  previous?: unknown;
  previewRequest?: number;
  onDelivered?: () => void;
  onRetryingChange?: (retrying: boolean) => void;
}): import("react").ReactNode;
