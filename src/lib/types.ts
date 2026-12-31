export const CHUNK_SIZE = 4 * 1024 * 1024;
export const INLINE_LIMIT = 2048;
export const MAX_VERSIONS = 20;

export interface ChunkRef {
  h: string;
  s: number;
}

export interface Version {
  id: string;
  at: number;
  size: number;
  mime: string;
  chunks: ChunkRef[];
  inline?: string;
}

export interface Node {
  id: string;
  type: "file" | "folder";
  name: string;
  parent: string | null;
  created: number;
  updated: number;
  starred?: boolean;
  trashed?: number;
  versions: Version[];
}

export interface Share {
  id: string;
  node: string;
  created: number;
  expires: number;
}

export interface Meta {
  rev: number;
  nodes: Record<string, Node>;
  shares: Record<string, Share>;
  pending: Record<string, { s: number; until: number }>;
  dead: Record<string, { s: number; at: number }>;
  sweeping: Record<string, number>;
  swept: Record<string, number>;
}

export interface Workspace {
  key: string;
  kind: "owner" | "guest";
  quota: number;
  maxNodes: number;
  maxRefs: number;
  ttlDays?: number;
}

export interface UploadFile {
  path: string[];
  size: number;
  mime: string;
  chunks: ChunkRef[];
  inline?: string;
  target?: string;
  base?: string;
}

export interface PublicVersion extends Omit<Version, "inline"> {
  inline?: boolean;
}

export interface PublicNode extends Omit<Node, "versions"> {
  versions: PublicVersion[];
}

export interface WorkspaceView {
  rev: number;
  kind: Workspace["kind"];
  nodes: PublicNode[];
  shares: (Share & { token: string })[];
  usage: { logical: number; stored: number; quota: number; chunks: number };
}
