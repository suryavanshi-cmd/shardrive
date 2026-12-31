export interface StoredObject {
  body: Uint8Array;
  etag: string;
}

export interface ObjectInfo {
  key: string;
  size: number;
  at: number;
}

export interface PutOptions {
  ifMatch?: string;
  ifAbsent?: boolean;
  ttlDays?: number;
}

export interface ObjectStore {
  readonly name: string;
  get(key: string): Promise<StoredObject | null>;
  put(key: string, body: Uint8Array, options?: PutOptions): Promise<string>;
  del(keys: string[]): Promise<void>;
  list(prefix: string): Promise<ObjectInfo[]>;
}

export class PreconditionFailed extends Error {
  constructor(key: string) {
    super(`Precondition failed for ${key}`);
    this.name = "PreconditionFailed";
  }
}
