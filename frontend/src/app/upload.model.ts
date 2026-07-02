export type UploadStageId =
  | 'idle'
  | 'preparing'
  | 'initializing'
  | 'uploading'
  | 'finalizing'
  | 'completed';

export type StageState = 'pending' | 'active' | 'complete';

export type UploadStage = {
  id: Exclude<UploadStageId, 'idle'>,
  label: string,
  description: string;
}

export type UploadTimelineItem = UploadStage & {
  state: StageState;
  statusLabel: 'Waiting' | 'Processing' | 'Checked';
}

export type Chunk = {
  index: number;
  blob: Blob
}

export type InitUploadRequest = {
  fileName: string;
  fileSize: number;
}

export type InitUploadResponse = {
  uploadId: string;
  chunkSize: number;
  totalChunks: number;
}

export type UploadProgressEvent =
  | { type: 'initialized'; uploadId: string; chunkSize: number; totalChunks: number }
  | { type: 'chunk-uploaded'; uploadedChunks: number; totalChunks: number }
  | { type: 'completed' }


