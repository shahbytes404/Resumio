import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { UploadService } from './upload.service';
import { Subscription } from 'rxjs';
import { StageState, UploadStage, UploadStageId, UploadTimelineItem } from './upload.model';

@Component({
  selector: 'app-root',
  standalone: true,
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  private readonly uploadService = inject(UploadService);
  private readonly destroyRef = inject(DestroyRef);
  private uploadSubscription: Subscription | null = null;

  readonly title = 'Resumio Upload';
  readonly subtitle =
    'Upload a file once and let the app handle chunking, transfer and completion while keeping the user informed';
  readonly defaultChunkSize = 100 * 1024 * 1024;
  readonly selectedFile = signal<File | null>(null);
  readonly uploadId = signal<string | null>(null);
  readonly totalChunks = signal(0);
  readonly uploadedChunks = signal(0);
  readonly activeStage = signal<UploadStageId>('idle');
  readonly stageMessage = signal('Choose a file to begin.');
  readonly isUploading = signal(false);
  readonly isDragOver = signal(false);
  readonly errorMessage = signal('');
  readonly canRetry = signal(false);

  private readonly stageOrder: UploadStageId[] = [
    'idle',
    'preparing',
    'initializing',
    'uploading',
    'finalizing',
    'completed',
  ];

  readonly stages: UploadStage[] = [
    {
      id: 'preparing',
      label: 'Preparing file',
      description: 'The file is measured and split into smaller parts so the upload stays reliable',
    },
    {
      id: 'initializing',
      label: 'Reserve upload',
      description: 'The server opens a secure upload session and prepares a place for the file.',
    },
    {
      id: 'uploading',
      label: 'Transfer chunks',
      description: 'Each chunk is uploaded one by one and checked before it is accepted.',
    },
    {
      id: 'finalizing',
      label: 'Verify and finish',
      description: 'The backend rebuilds the final file and verifies that nothing was corrupted.',
    },
    {
      id: 'completed',
      label: 'Ready',
      description: 'The file is uploaded and the flow is complete.',
    },
  ];

  readonly selectedFileName = computed(() => this.selectedFile()?.name ?? 'No file selected');
  readonly selectedFileSize = computed(() => this.formatBytes(this.selectedFile()?.size ?? 0));

  readonly progressPercentage = computed(() => {
    const total = this.totalChunks();
    if (!total) {
      return this.activeStage() === 'completed' ? 100 : 0;
    }

    return Math.round((this.uploadedChunks() / total) * 100);
  });

  readonly completedStageCount = computed(
    () => this.timelineItems().filter((stage) => stage.state === 'complete').length,
  );

  readonly timelineItems = computed<UploadTimelineItem[]>(() => {
    return this.stages.map((stage) => {
      const state = this.getStageState(stage.id);

      return {
        ...stage,
        state,
        statusLabel: this.getStatusLabel(state),
      };
    });
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.uploadSubscription?.unsubscribe();
    });
  }

  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    this.handleFileSelection(file);
  }

  onDragOver(event: DragEvent) {
    event.preventDefault();
    if (!this.isUploading()) {
      this.isDragOver.set(true);
    }
  }

  onDragLeave(event: DragEvent) {
    event.preventDefault();
    this.isDragOver.set(false);
  }

  onDrop(event: DragEvent) {
    event.preventDefault();
    this.isDragOver.set(false);
    if (this.isUploading()) {
      return;
    }

    const file = event.dataTransfer?.files?.[0] ?? null;
    this.handleFileSelection(file);
  }

  startUpload() {
    const file = this.selectedFile();
    if (!file || this.isUploading()) {
      return;
    }

    this.resetUploadState();
    this.isUploading.set(true);
    this.canRetry.set(false);
    this.activeStage.set('preparing');
    this.stageMessage.set('Preparing file and calculating chunk plan...');

    this.totalChunks.set(this.uploadService.estimateChunkCount(file, this.defaultChunkSize));

    this.uploadSubscription = this.uploadService.uploadFile(file).subscribe({
      next: (event) => {
        switch (event.type) {
          case 'initialized':
            this.activeStage.set('initializing');
            this.stageMessage.set('Creating an upload session...');
            this.uploadId.set(event.uploadId);
            this.totalChunks.set(event.totalChunks);
            break;
          case 'chunk-uploaded':
            if (this.activeStage() !== 'uploading') {
              this.activeStage.set('uploading');
              this.stageMessage.set('Uploading chunks and validating each part...');
            }
            this.uploadedChunks.set(event.uploadedChunks);
            this.totalChunks.set(event.totalChunks);
            this.stageMessage.set(
              `Uploaded chunk ${event.uploadedChunks} of ${event.totalChunks}.`,
            );
            if (event.uploadedChunks === event.totalChunks) {
              this.activeStage.set('finalizing');
              this.stageMessage.set('Finalizing upload and verifying the full file hash...');
            }
            break;
          case 'completed':
            this.activeStage.set('completed');
            this.stageMessage.set('Upload completed successfully. You file is ready.');
            this.isUploading.set(false);
            this.canRetry.set(false);
            this.clearUploadSubscription();
            break;
        }
      },
      error: (error: unknown) => {
        console.error(error);
        this.errorMessage.set(this.getErrorMessage(error));
        this.stageMessage.set('Something went wrong while processing the file.');
        this.isUploading.set(false);
        this.canRetry.set(true);
        this.clearUploadSubscription();
      },
    });
  }

  cancelUpload() {
    if (!this.isUploading()) {
      return;
    }

    this.uploadSubscription?.unsubscribe();
    this.clearUploadSubscription();
    this.isUploading.set(false);
    this.canRetry.set(true);
    this.errorMessage.set('Upload cancelled. You can retry the same file when you are ready.');
    this.stageMessage.set('The upload was stopped before completion');
  }

  retryUpload() {
    if (!this.selectedFile() || this.isUploading()) {
      return;
    }

    this.startUpload();
  }

  private formatBytes(bytes: number): string {
    if (!bytes) {
      return '0 B';
    }

    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const value = bytes / 1024 ** unitIndex;

    return `${value.toFixed(value >= 10 || unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;

    /*
    bytes = 2048
    unitIndex = 1

    1024 ** 1 = 1024
    value = 2048 / 1024 = 2

    bytes = 5 * 1024 * 1024
    unitIndex = 2

    1024 ** 2 = 1,048,576
    value = 5,242,880 / 1,048,576 = 5
    * */
  }

  private getStageState(stageId: Exclude<UploadStageId, 'idle'>): StageState {
    if (this.activeStage() === 'idle') {
      return 'pending';
    }

    if (this.activeStage() === 'completed') {
      return 'complete';
    }

    const currentIndex = this.stageOrder.indexOf(this.activeStage());
    const stageIndex = this.stageOrder.indexOf(stageId);

    if (stageId === this.activeStage()) {
      return 'active';
    }

    if (currentIndex > stageIndex) {
      return 'complete';
    }

    return 'pending';
  }

  private getStatusLabel(state: StageState): UploadTimelineItem['statusLabel'] {
    if (state === 'complete') {
      return 'Checked';
    }
    if (state === 'active') {
      return 'Processing';
    }

    return 'Waiting';
  }

  private handleFileSelection(file: File | null) {
    this.selectedFile.set(file);
    this.resetUploadState();
    this.canRetry.set(false);

    if (file) {
      this.stageMessage.set(`Selected ${file.name}. Ready to upload.`);
    }
  }

  private resetUploadState() {
    this.uploadSubscription?.unsubscribe();
    this.clearUploadSubscription();
    this.uploadId.set(null);
    this.totalChunks.set(0);
    this.uploadedChunks.set(0);
    this.activeStage.set('idle');
    this.errorMessage.set('');
  }

  private clearUploadSubscription() {
    this.uploadSubscription = null;
  }

  private getErrorMessage(error: unknown) {
    if (error instanceof Error) {
      return error.message;
    }
    return 'Upload failed. Please try again.';
  }
}
