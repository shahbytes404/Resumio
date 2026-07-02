import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { UPLOAD_API_BASE_URL } from './upload-api.token';
import { Chunk, InitUploadRequest, InitUploadResponse, UploadProgressEvent } from './upload.model';
import { concat, concatMap, from, ignoreElements, map, Observable, of, switchMap } from 'rxjs';

@Injectable({
  providedIn: 'root',
})
export class UploadService {
  private readonly http = inject(HttpClient);
  private readonly apiBaseUrl = inject(UPLOAD_API_BASE_URL);

  estimateChunkCount(file: File, chunkSize: number) {
    return this.createChunks(file, chunkSize).length;
  }

  private createChunks(file: File, chunkSize: number) {
    const chunks: Chunk[] = [];
    let start = 0;
    let index = 0;

    while (start < file.size) {
      const end = Math.min(start + chunkSize, file.size);

      chunks.push({
        index,
        blob: file.slice(start, end),
      });

      start = end;
      index++;
    }

    return chunks;
  }

  uploadFile(file: File): Observable<UploadProgressEvent> {
    return this.initUpload({
      fileName: file.name,
      fileSize: file.size,
    }).pipe(
      switchMap((initResponse) => {
        const chunks = this.createChunks(file, initResponse.chunkSize);
        const initializedEvent: UploadProgressEvent = {
          type: 'initialized',
          uploadId: initResponse.uploadId,
          chunkSize: initResponse.chunkSize,
          totalChunks: initResponse.totalChunks,
        };
        const chunkEvents$ = from(chunks).pipe(
          concatMap((chunk) =>
            this.uploadChunk(initResponse.uploadId, chunk).pipe(
              map(() => ({
                type: 'chunk-uploaded' as const,
                uploadedChunks: chunk.index + 1,
                totalChunks: chunks.length,
              })),
            ),
          ),
        );

        const complete$ = this.completeUpload(initResponse.uploadId, file).pipe(ignoreElements());

        return concat(
          of(initializedEvent),
          chunkEvents$,
          complete$,
          of<UploadProgressEvent>({ type: 'completed' }),
        );
      }),
    );
  }

  private initUpload(request: InitUploadRequest): Observable<InitUploadResponse> {
    return this.http.post<InitUploadResponse>(this.buildUrl('/upload/init'), request);
  }

  private sha256(blob: Blob): Observable<string> {
    return from(blob.arrayBuffer()).pipe(
      switchMap((buffer) => from(crypto.subtle.digest('SHA-256', buffer))),
      map((hashBuffer) => Array.from(new Uint8Array(hashBuffer))),
      map((hashArray) => hashArray.map((byte) => byte.toString(16).padStart(2, '0')).join('')),
    );
  }

  private buildUrl(path: string) {
    return `${this.apiBaseUrl}${path}`;
  }

  private uploadChunk(uploadId: string, chunk: Chunk): Observable<unknown> {
    return this.sha256(chunk.blob).pipe(
      switchMap((chunkHash) =>
        this.http.put(this.buildUrl('/upload/chunk'), chunk.blob, {
          headers: {
            uploadId,
            chunkIndex: chunk.index.toString(),
            chunkHash,
          },
        }),
      ),
    );
  }

  private completeUpload(uploadId: string, file: File): Observable<string> {
    return this.sha256(file).pipe(
      switchMap((fileHash) =>
        this.http.post(
          this.buildUrl(`/upload/complete?uploadId=${uploadId}&fileHash=${fileHash}`),
          {},
          {
            responseType: 'text',
          },
        ),
      ),
    );
  }
}

/*
blob -> bytes -> SHA-256 digest -> byte array -> hex string

const blob = new Blob(['hi'])

1. from(blob.arrayBuffer())

for 'hi', text bytes will be like

[104, 105]

2. switchMap((buffer) => from(crypto.subtle.digest('SHA-256', buffer)))

[104, 105] -> 32 - byte fingerprint

[171, 205, 239, 1]

3.       map((hashBuffer) => Array.from(new Uint8Array(hashBuffer))),

ArrayBuffer -> Uint8Array -> [171, 205, 239, 1]

4.       map((hashArray) => hashArray.map((byte) => byte.toString(16).padStart(2, '0')).join('')),

171 -> 'ab'
205 -> 'cd'
239 -> 'ef'
1   -> '01'

abcdef01

 */
